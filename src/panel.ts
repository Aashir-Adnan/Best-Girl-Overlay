// The app's own window: private mode, her size, start at login, stop.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const priv = el<HTMLInputElement>("private"), login = el<HTMLInputElement>("login"), size = el<HTMLInputElement>("size");

function showPrivate(on: boolean) {
  priv.checked = on;
  el("title").textContent = on ? "She's asleep" : "She's up";
  el("status").textContent = on ? "Your keyboard and mouse are switched off for her." : "Typing along at the bottom of your screen.";
}

function showSize() {
  el("size-now").textContent = `${size.value}%`;
  size.setAttribute("aria-valuetext", `${size.value}%`);
}

async function main() {
  await listen<boolean>("private", (e) => showPrivate(e.payload));
  showPrivate(await invoke<boolean>("is_private"));
  priv.onchange = () => invoke("set_private", { on: priv.checked });

  size.value = String(await invoke<number>("size"));
  showSize();
  const setSize = (save: boolean) => { showSize(); void invoke("set_size", { percent: Number(size.value), save }); };
  size.oninput = () => setSize(false);    // she follows the slider
  size.onchange = () => setSize(true);    // let go

  // null: this desktop doesn't start apps at login by itself.
  const starts = await invoke<boolean | null>("starts_at_login");
  if (starts !== null) {
    login.checked = starts;
    el("login-row").hidden = false;
    login.onchange = async () => { login.checked = await invoke<boolean>("set_starts_at_login", { on: login.checked }); };
  }
  el("stop").onclick = () => invoke("stop");
}
main();
