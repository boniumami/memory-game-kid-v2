/* =========================================================
 * utils.js - 通用工具函数
 * ========================================================= */

/** 选择单个元素 */
const $ = (sel) => document.querySelector(sel);
/** 选择多个元素（返回数组） */
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

/** 洗牌（Fisher-Yates），返回新数组 */
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** 从数组中随机取 n 个不重复元素 */
function sample(arr, n) {
  return shuffle(arr).slice(0, Math.min(n, arr.length));
}

/** 返回 YYYY-MM-DD 格式的本地日期字符串 */
function todayStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** 计算两个日期字符串相差的天数（b - a） */
function daysBetween(aStr, bStr) {
  const a = new Date(aStr + "T00:00:00");
  const b = new Date(bStr + "T00:00:00");
  return Math.round((b - a) / (1000 * 60 * 60 * 24));
}

/* ---------- 语音朗读 ----------
 * 浏览器（尤其微信内置浏览器 / iOS Safari）会拦截"非用户手势"触发的语音。
 * 策略：
 *  1) 首次用户交互（点击/触摸/按键）时解锁语音，并播放一段静音"预热"，
 *     让后续 speak 在已解锁的上下文中生效；
 *  2) 未解锁前调用 speak 时，把文案暂存，解锁后补播最近一条；
 *  3) 所有 speak 调用都发生在点击回调或点击后的同步流程中，避免自动播放限制。
 */
const Speech = {
  unlocked: false,
  pending: null,
  voice: null,        // 选中的音色
  voicesReady: false, // 音色列表是否已加载
  spokenOnce: {},     // 记录已朗读过的"一次性"提示（key -> true）

  /** 在用户手势中调用：解锁并预热语音引擎 */
  unlock() {
    if (this.unlocked) return;
    if (!("speechSynthesis" in window)) return;
    this.unlocked = true;
    try {
      // 播放一段极短静音，激活语音引擎（iOS/微信需要）
      const warm = new SpeechSynthesisUtterance(" ");
      warm.volume = 0;
      warm.lang = CONFIG.speech.lang;
      window.speechSynthesis.speak(warm);
    } catch (e) {
      /* 忽略 */
    }
    // 补播解锁前暂存的文案
    if (this.pending) {
      const t = this.pending;
      this.pending = null;
      speak(t);
    }
  },
};

/** 从可用音色中挑选最合适的中文音色（按优先级匹配） */
function pickVoice() {
  if (!("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  if (!voices.length) return null;
  const lang = (CONFIG.speech.lang || "zh-CN").toLowerCase();
  const zhVoices = voices.filter((v) => (v.lang || "").toLowerCase().startsWith("zh"));
  const pool = zhVoices.length ? zhVoices : voices;
  const priority = CONFIG.speech.voicePriority || [];
  for (const key of priority) {
    const k = key.toLowerCase();
    const hit = pool.find(
      (v) =>
        (v.name || "").toLowerCase().includes(k) ||
        (v.voiceURI || "").toLowerCase().includes(k)
    );
    if (hit) return hit;
  }
  // 回退：优先精确匹配 lang 的中文音色，否则第一个中文音色
  return (
    pool.find((v) => (v.lang || "").toLowerCase() === lang) ||
    pool[0] ||
    null
  );
}

/** 初始化音色：监听 voiceschanged，异步加载完成后重新挑选 */
function initVoices() {
  if (!("speechSynthesis" in window)) return;
  const refresh = () => {
    const v = pickVoice();
    if (v) {
      Speech.voice = v;
      Speech.voicesReady = true;
    }
  };
  refresh();
  if (typeof window.speechSynthesis.addEventListener === "function") {
    window.speechSynthesis.addEventListener("voiceschanged", refresh);
  } else {
    window.speechSynthesis.onvoiceschanged = refresh;
  }
}

/** 把长文本按标点拆成短句（保留标点），用于自然断句朗读 */
function splitSentences(text) {
  const re = CONFIG.speech.sentenceSplit;
  if (!re) return [text];
  const parts = text.split(re);
  const out = [];
  for (let i = 0; i < parts.length; i += 2) {
    const body = parts[i] || "";
    const punct = parts[i + 1] || "";
    const seg = (body + punct).trim();
    if (seg) out.push(seg);
  }
  return out.length ? out : [text];
}

/** 语音朗读（带开关与兼容判断；未解锁时暂存；自动断句 + 选音色） */
function speak(text) {
  if (!CONFIG.speech.enabled || !text) return;
  if (!("speechSynthesis" in window)) return;
  // 尚未经过用户手势解锁：暂存，等解锁后补播
  if (!Speech.unlocked) {
    Speech.pending = text;
    return;
  }
  try {
    window.speechSynthesis.cancel();
    // 音色列表可能异步加载，未就绪时再尝试一次
    if (!Speech.voice) {
      Speech.voice = pickVoice();
    }
    const sentences = splitSentences(String(text));
    const pause = CONFIG.speech.sentencePauseMs || 0;
    // cancel 后立即 speak 在部分浏览器会被吞，稍作延时再入队
    setTimeout(() => {
      if (!CONFIG.speech.enabled) return;
      sentences.forEach((seg, idx) => {
        const u = new SpeechSynthesisUtterance(seg);
        u.lang = CONFIG.speech.lang;
        u.rate = CONFIG.speech.rate;
        u.pitch = CONFIG.speech.pitch;
        u.volume = CONFIG.speech.volume != null ? CONFIG.speech.volume : 1;
        if (Speech.voice) u.voice = Speech.voice;
        window.speechSynthesis.speak(u);
        // 句间自然停顿：插入一段静音
        if (pause > 0 && idx < sentences.length - 1) {
          const gap = new SpeechSynthesisUtterance(" ");
          gap.volume = 0;
          gap.lang = CONFIG.speech.lang;
          window.speechSynthesis.speak(gap);
        }
      });
    }, 60);
  } catch (e) {
    /* 忽略语音错误，不影响游戏 */
  }
}

/**
 * 只朗读一次的提示（同一 key 只念一次，之后静默）。
 * 用于各关卡每轮开头的"策略提示"，避免重复朗读。
 * 注意：文字提示仍由 setStrategy 正常显示，不受影响。
 */
function speakOnce(key, text) {
  if (Speech.spokenOnce[key]) return;
  Speech.spokenOnce[key] = true;
  speak(text);
}


/** 绑定一次性用户手势解锁（在 main.js 初始化时调用） */

function bindSpeechUnlock() {
  const handler = () => {
    Speech.unlock();
    document.removeEventListener("pointerdown", handler, true);
    document.removeEventListener("touchstart", handler, true);
    document.removeEventListener("click", handler, true);
    document.removeEventListener("keydown", handler, true);
  };
  document.addEventListener("pointerdown", handler, true);
  document.addEventListener("touchstart", handler, true);
  document.addEventListener("click", handler, true);
  document.addEventListener("keydown", handler, true);
}


