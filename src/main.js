import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, ipcMain } from "electron";
import { createPerson, loadState, saveState, applyMood, publicPerson } from "./state.js";
import { voiceSystem, moodSystem } from "./prompt.js";
import { complete, parseMood } from "./model.js";
import { gateSelfCheck } from "./gates.js";

gateSelfCheck();

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const stateFile = path.join(root, "data", "person.json");
let scene = [];

function personOrNull() {
  const person = loadState(stateFile);
  return person ? publicPerson(person) : null;
}

function createWindow() {
  const win = new BrowserWindow({
    width: 420,
    height: 720,
    minWidth: 360,
    minHeight: 560,
    title: "TalkTalk",
    backgroundColor: "#141210",
    webPreferences: {
      preload: path.join(root, "src", "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadFile(path.join(root, "src", "index.html"));
}

ipcMain.handle("person:get", () => personOrNull());

ipcMain.handle("person:create", (_event, { name, tone }) => {
  if (loadState(stateFile)) throw new Error("这个人已经在了");
  const cleanedName = String(name || "").trim();
  const cleanedTone = String(tone || "").trim();
  if (!cleanedName || !cleanedTone) throw new Error("名字和初始语气都不能空");
  scene = [];
  return publicPerson(createPerson(stateFile, { name: cleanedName, tone: cleanedTone }));
});

ipcMain.handle("scene:send", async (_event, text) => {
  const person = loadState(stateFile);
  if (!person) throw new Error("还没有这个人");
  const line = String(text || "").trim();
  if (!line) throw new Error("空话不发");
  scene.push({ role: "user", content: line });
  try {
    const reply = await complete({ system: voiceSystem(person), messages: scene });
    scene.push({ role: "assistant", content: reply });
    return { reply, name: person.name };
  } catch (error) {
    scene.pop();
    throw error;
  }
});

ipcMain.handle("scene:end", async () => {
  const person = loadState(stateFile);
  if (!person) throw new Error("还没有这个人");
  if (scene.length === 0) {
    return { updated: false, person: publicPerson(person) };
  }
  const raw = await complete({
    system: moodSystem(person),
    messages: scene,
    temperature: 0.4,
  });
  applyMood(person, parseMood(raw));
  saveState(stateFile, person);
  scene = [];
  return { updated: true, person: publicPerson(person) };
});

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  app.quit();
});
