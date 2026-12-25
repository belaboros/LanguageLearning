// Pronunciation, using the voices built into the browser and operating system.
import { langName, toast } from './ui.js';

const synth = window.speechSynthesis;
const warned = new Set();
synth?.getVoices(); // browsers load the list in the background after the first call

const voiceFor = (lang) => {
  const matches = (synth?.getVoices() ?? []).filter((v) => v.lang.toLowerCase().split(/[-_]/)[0] === lang);
  return matches.find((v) => v.default) ?? matches[0];
};

export const canSpeak = (lang) => Boolean(voiceFor(lang));

export function speak(text, lang) {
  const voice = voiceFor(lang);
  if (!voice) {
    // Reading a word with the wrong language's voice would teach the wrong sound.
    if (!warned.has(lang)) toast(`This device has no ${langName(lang)} voice, so words are not read aloud.`);
    warned.add(lang);
    return;
  }
  synth.cancel();
  // "lo(s) / la(s)" is read as "los, las".
  const utterance = new SpeechSynthesisUtterance(text.replace(/[()]/g, '').replace(/([.!?])\s*\/\s*/g, '$1 ').replace(/\s*\/\s*/g, ', '));
  utterance.voice = voice;
  utterance.lang = voice.lang;
  utterance.rate = 0.9;
  synth.speak(utterance);
}
