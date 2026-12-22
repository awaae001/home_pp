import * as THREE from 'three';
import { createInvertText } from './invertText';
import { followScalar, ramp } from './math';
import { createObservationDeck } from './observationDeck';
import { ENDING_COVERED, GLASS_FOLLOW_SHIFT, GLASS_ONWARD_SHIFT, creditsOpacity, glassInkOpacity } from './path';
import { createSpeeder } from './speeder';
import { createStoryCamera } from './storyCamera';
import { createVoyageText } from './voyageText';
import type { EndingWords, StoryBeats, StoryScreens } from './types';

/*
 * 滚动剧情的统一入口：读滚动进度 → 平滑 → 切成各段 → 交给镜头、观景窗、飞船和网页上的字。
 * 回到星图时由这里把剧情留下的东西（变焦、玻璃模糊、借物表、观景窗）一次撤干净。
 */

const FOLLOW_RATE = 5;
/** 进舱以后跟得更紧 */
const INSIDE_FOLLOW_RATE = 10;
/** 收尾走到这里时，远航的星星已经淡掉 */
const VOYAGE_GONE = 0.45;
/** 远航最暗的时候，窗外星空压暗多少 */
const VOYAGE_DIM = 0.9;
/** 远航里跟得慢一些：滚轮一顿一顿的，大船不能跟着一顿一顿 */
const VOYAGE_FOLLOW_RATE = 4;
/** 前 3 屏是镜头从全景飞进舱里，之后才按 screens 分段 */
const INTRO_SCREENS = 3;

/**
 * play：跟着滚动走；
 * hold：剧情停在原地，镜头交给用户（dev 用的自由视角）；
 * off：回到星图，剧情全部撤掉
 */
export type StoryMode = 'play' | 'hold' | 'off';

export interface StoryScroll {
  /** 返回剧情是否还在动，静止时外面可以降帧 */
  readonly update: (delta: number, mode: StoryMode) => boolean;
  readonly render: () => void;
  readonly resize: () => void;
  readonly dispose: () => void;
}

const setRootVar = (name: string, value: number, digits = 3): void => {
  document.documentElement.style.setProperty(name, value.toFixed(digits));
};

function readScreens(track: HTMLElement | null): StoryScreens {
  const read = (value: string | undefined, fallback: number) => Number(value ?? fallback);
  return {
    walk: read(track?.dataset.walkScreens, 3),
    fly: read(track?.dataset.flyScreens, 1),
    pull: read(track?.dataset.pullScreens, 1),
    ending: read(track?.dataset.endingScreens, 1),
    retreat: read(track?.dataset.retreatScreens, 1),
    voyage: read(track?.dataset.voyageScreens, 5),
    home: read(track?.dataset.homeScreens, 1),
  };
}

/** 第 3 屏以后按 走路 → 飞船 → 远拉 → 尽头 → 后退 → 远航 → 回家 一段段排 */
function storyBeats(story: number, screens: StoryScreens): StoryBeats {
  const at = story - INTRO_SCREENS;
  const flyAt = screens.walk;
  const pullAt = flyAt + screens.fly;
  const endingAt = pullAt + screens.pull;
  const retreatAt = endingAt + screens.ending;
  const voyageAt = retreatAt + screens.retreat;
  const homeAt = voyageAt + screens.voyage;
  return {
    walk: ramp(at, 0, flyAt),
    fly: ramp(at, flyAt, pullAt),
    pull: ramp(at, pullAt, endingAt),
    ending: ramp(at, endingAt, retreatAt),
    retreat: ramp(at, retreatAt, voyageAt),
    voyage: ramp(at, voyageAt, homeAt),
    home: ramp(at, homeAt, homeAt + screens.home),
  };
}

export function createStoryScroll(
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  target: THREE.Vector3,
): StoryScroll {
  const scroller = document.getElementById('main-content');
  const aboutStage = document.getElementById('about-stage');
  const credits = document.getElementById('credits');
  const endingTexts = [...document.querySelectorAll<HTMLElement>('.ending-words')];
  const screens = readScreens(document.getElementById('about-track'));
  const voyageStart = INTRO_SCREENS + screens.walk + screens.fly + screens.pull + screens.ending + screens.retreat;
  const invertText = createInvertText(document.querySelectorAll<HTMLElement>('.invert-text'));
  const speeder = createSpeeder(scene);
  const deck = createObservationDeck(document.getElementById('glass-canvas') as HTMLCanvasElement);
  const storyCamera = createStoryCamera(camera, target, deck);

  const voyageText = createVoyageText();

  setRootVar('--deck-follow', GLASS_FOLLOW_SHIFT, 4);
  setRootVar('--deck-onward', GLASS_ONWARD_SHIFT, 4);

  /** 平滑后的滚动进度：各段都从它算，快速回滚时也按顺序一段段退回去 */
  let story = 0;
  /** 窗外飞船这一帧飞到哪，冻结时停在原处 */
  let fly: number | undefined;
  let active = true;
  /** 用来抖火苗、闪星星 */
  let time = 0;

  /** 结尾那两句话：没出场时缩成 0，invertText 会跳过它 */
  const showWords = (all: readonly EndingWords[] | undefined): void => {
    endingTexts.forEach((text, i) => {
      const words = all?.[i];
      const set = (name: string, value: number) => text.style.setProperty(name, value.toFixed(4));
      set('--words', words?.opacity ?? 0);
      set('--words-scale', words && words.opacity > 0 ? words.scale : 0);
      set('--words-x', words?.x ?? 0);
      set('--words-y', words?.y ?? 0);
    });
  };

  const play = (delta: number): boolean => {
    const progress = scroller ? scroller.scrollTop / Math.max(scroller.clientHeight, 1) : 0;
    // 滚多少走多少，带一点平滑
    const insideRate = Math.min(progress, story) > voyageStart ? VOYAGE_FOLLOW_RATE : INSIDE_FOLLOW_RATE;
    const follow = 1 - Math.exp(-(progress > 1 ? insideRate : FOLLOW_RATE) * delta);
    story = followScalar(story, progress, follow);
    const beats = storyBeats(story, screens);
    const shot = storyCamera.update(progress, follow, beats);

    deck.setVisible(shot.inside);
    const { shift, recede, words } = deck.update(beats);
    fly = shot.inside ? beats.fly : undefined;

    aboutStage?.style.setProperty('--zoom', shot.zoom.toFixed(4));
    // 被黑块盖住时走廊换成了飞船，玻璃也没了，窗外不再模糊
    setRootVar('--glass', beats.ending < ENDING_COVERED ? shot.glass : 0);
    setRootVar('--recede', recede, 4);
    // 卡片和玻璃上的字跟着舱一起往左挪
    setRootVar('--deck-shift', shift, 4);
    setRootVar('--glass-ink', glassInkOpacity(beats.ending));
    const shown = shot.inside ? creditsOpacity(beats.ending) : 0;
    setRootVar('--credits', shown);
    credits?.toggleAttribute('data-shown', shown > 0);
    showWords(shot.inside ? words : undefined);

    setRootVar('--dim', (shot.voyage?.dim ?? 0) * VOYAGE_DIM);
    deck.voyage.update(shot.voyage, 1 - ramp(beats.home, 0, VOYAGE_GONE), time);
    voyageText.update(camera, deck.voyage.frame, beats, shot.voyage);

    return story !== progress || shot.moving;
  };

  const leave = (): void => {
    fly = undefined;
    storyCamera.reset();
    deck.setVisible(false);
    setRootVar('--glass', 0);
    setRootVar('--credits', 0);
    credits?.removeAttribute('data-shown');
    showWords(undefined);
    setRootVar('--dim', 0);
    voyageText.hide();
  };

  return {
    update: (delta, mode) => {
      let moving = true;
      time += delta;
      if (mode !== 'play') {
        storyCamera.release();
      }
      if (mode === 'off') {
        if (active) {
          leave();
        }
      } else if (mode === 'play') {
        moving = play(delta);
      }
      active = mode !== 'off';
      if (active) {
        invertText.update(camera);
      }
      speeder.update(delta, camera, fly);
      return moving;
    },
    render: () => deck.render(camera),
    resize: deck.resize,
    dispose: () => {
      speeder.dispose();
      deck.dispose();
    },
  };
}
