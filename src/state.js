import fs from "node:fs";
import path from "node:path";
import { SPINE_LINES } from "./spine.js";

export const DOING_STAGE0 = "在陪你说话";

function emptyPerson(now) {
  return {
    version: 1,
    name: null,
    tone: null,
    spine: [...SPINE_LINES],
    doing: DOING_STAGE0,
    mood: null,
    attitude: null,
    createdAt: now,
    updatedAt: now,
    moodUpdatedAt: null,
  };
}

export function loadState(file) {
  if (!fs.existsSync(file)) return null;
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  raw.spine = [...SPINE_LINES];
  raw.doing = DOING_STAGE0;
  return raw;
}

export function saveState(file, person) {
  person.spine = [...SPINE_LINES];
  person.doing = DOING_STAGE0;
  person.updatedAt = new Date().toISOString();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(person, null, 2));
  fs.renameSync(tmp, file);
  return person;
}

export function createPerson(file, { name, tone }) {
  const now = new Date().toISOString();
  const person = emptyPerson(now);
  person.name = name.trim();
  person.tone = tone.trim();
  return saveState(file, person);
}

export function publicPerson(person) {
  return {
    name: person.name,
    tone: person.tone,
    doing: person.doing,
    mood: person.mood,
    attitude: person.attitude,
    moodUpdatedAt: person.moodUpdatedAt,
  };
}

export function applyMood(person, { mood, attitude }) {
  const now = new Date().toISOString();
  person.mood = String(mood || "").trim().slice(0, 80);
  person.attitude = String(attitude || "").trim().slice(0, 80);
  person.moodUpdatedAt = now;
  return person;
}
