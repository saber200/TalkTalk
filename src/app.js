const who = document.querySelector("#who");
const meta = document.querySelector("#meta");
const log = document.querySelector("#log");
const setup = document.querySelector("#setup");
const composer = document.querySelector("#composer");
const draft = document.querySelector("#draft");
const end = document.querySelector("#end");
const error = document.querySelector("#error");

function showError(err) {
  error.textContent = err?.message || String(err || "");
}

function paint(person) {
  if (!person) {
    who.textContent = "TalkTalk";
    meta.textContent = "还没有这个人";
    setup.hidden = false;
    composer.hidden = true;
    end.hidden = true;
    return;
  }
  who.textContent = person.name;
  const bits = [person.doing, person.tone];
  if (person.mood) bits.push(person.mood);
  meta.textContent = bits.join(" · ");
  setup.hidden = true;
  composer.hidden = false;
  end.hidden = false;
  document.title = person.name;
}

function bubble(role, text, name) {
  const node = document.createElement("div");
  node.className = role === "user" ? "bubble mine" : "bubble his";
  if (role !== "user") {
    const label = document.createElement("span");
    label.className = "who-line";
    label.textContent = name;
    node.appendChild(label);
  }
  node.appendChild(document.createTextNode(text));
  log.appendChild(node);
  log.scrollTop = log.scrollHeight;
}

setup.addEventListener("submit", async (event) => {
  event.preventDefault();
  error.textContent = "";
  try {
    const person = await window.talktalk.createPerson({
      name: document.querySelector("#name").value,
      tone: document.querySelector("#tone").value,
    });
    paint(person);
  } catch (err) {
    showError(err);
  }
});

composer.addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = draft.value.trim();
  if (!text) return;
  error.textContent = "";
  draft.value = "";
  bubble("user", text);
  const send = document.querySelector("#send");
  send.disabled = true;
  try {
    const { reply, name } = await window.talktalk.send(text);
    bubble("assistant", reply, name);
  } catch (err) {
    showError(err);
  } finally {
    send.disabled = false;
    draft.focus();
  }
});

end.addEventListener("click", async () => {
  error.textContent = "";
  end.disabled = true;
  try {
    const result = await window.talktalk.endScene();
    paint(result.person);
    log.replaceChildren();
    bubble("assistant", result.updated ? "这场我记下了。" : "这场还没说话。", result.person.name);
  } catch (err) {
    showError(err);
  } finally {
    end.disabled = false;
  }
});

window.talktalk.getPerson().then(paint).catch(showError);
