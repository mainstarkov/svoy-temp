const identity = document.querySelector("#identity");
const verification = document.querySelector("#verification");
const profile = document.querySelector("#profile");
const modeLink = document.querySelector("#switch-mode");
const notice = document.querySelector("#notice");
const captcha = document.querySelector("#captcha");
const google = document.querySelector("#google");
const renew = document.querySelector("#renew");
const code = verification.elements.code;
const flow = new URLSearchParams(location.search).get("aspart");
const prefersDark = matchMedia("(prefers-color-scheme: dark)");
let request, challenge, phase, busy;

const themeButton = document.querySelector("#auth-theme");
const themeKey = "svoy-landing-theme";
let chosenTheme;
try { chosenTheme = localStorage.getItem(themeKey); } catch {}

function theme() {
  const dark = chosenTheme === "dark" || (chosenTheme !== "light" && prefersDark.matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  themeButton.setAttribute("aria-pressed", String(dark));
  themeButton.textContent = dark ? "☀" : "☾";
}
themeButton.addEventListener("click", () => {
  chosenTheme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  try { localStorage.setItem(themeKey, chosenTheme); } catch {}
  theme();
});
window.addEventListener("storage", event => {
  if (event.key !== themeKey && event.key !== null) return;
  chosenTheme = event.newValue;
  theme();
});
theme();
prefersDark.addEventListener("change", theme);

function message(text = "") {
  notice.textContent = text;
  notice.hidden = !text;
}

function showIdentity() {
  const register = location.hash === "#registration";
  profile.hidden = profile.disabled = !register;
  document.querySelector("#auth-title").textContent = register ? "Регистрация спортсмена" : "Вход для спортсменов";
  document.querySelector("#description").textContent = register
    ? "Создай аккаунт, чтобы писать тренерам и записываться на занятия."
    : "Подтверди почту, чтобы войти в кабинет.";
  modeLink.href = register ? "#login" : "#registration";
  modeLink.textContent = register ? "Уже есть аккаунт? Войти" : "Нет аккаунта? Зарегистрироваться";
  identity.hidden = modeLink.hidden = google.hidden = false;
  verification.hidden = true;
  message();
}

function showChallenge(next, nextPhase) {
  challenge = next;
  phase = nextPhase;
  identity.hidden = modeLink.hidden = google.hidden = true;
  verification.hidden = false;
  captcha.hidden = phase !== "captcha";
  if (captcha.hidden) captcha.removeAttribute("src");
  else captcha.src = challenge.imageUrl;
  code.value = "";
  code.inputMode = phase === "captcha" ? "numeric" : "text";
  code.autocomplete = phase === "captcha" ? "off" : "one-time-code";
  document.querySelector("#code-label span").textContent = phase === "captcha" ? "Код с картинки" : "Код из письма";
  renew.textContent = phase === "captcha" ? "Обновить картинку" : "Отправить код ещё раз";
  message(phase === "email" ? "Код отправлен на " + challenge.email : "");
  code.focus();
}

async function post(path, payload) {
  const response = await fetch("/api/auth/" + path, {
    method: "POST",
    headers: {"Content-Type":"application/json"},
    body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Попробуй ещё раз.");
  return data;
}

async function run(action) {
  if (busy) return;
  busy = true;
  const buttons = document.querySelectorAll("form button, #google");
  buttons.forEach(button => button.disabled = true);
  message();
  try { await action(); }
  catch (error) { message(error instanceof TypeError || error instanceof SyntaxError ? "Сервис входа временно недоступен. Попробуй позже." : error.message); }
  finally { busy = false; buttons.forEach(button => button.disabled = false); }
}

identity.addEventListener("submit", event => {
  event.preventDefault();
  const {email,firstName,lastName} = Object.fromEntries(new FormData(identity));
  request = profile.disabled ? {email,intent:"login"} : {email,intent:"register",profile:{firstName,lastName,username:"s" + crypto.randomUUID().replaceAll("-", "").slice(0,31)}};
  run(async () => showChallenge(await post("captcha/create", request), "captcha"));
});
function challengePayload() {
  return {challengeId:challenge.challengeId,email:challenge.email};
}
verification.addEventListener("submit", event => {
  event.preventDefault();
  run(async () => {
    const result = await post(phase + "/verify", {...challengePayload(),code:code.value.trim()});
    if (result.mailChallenge) showChallenge(result.mailChallenge, "email");
    else if (result.verified) location.replace("/auth/finish?state=" + encodeURIComponent(flow));
  });
});
renew.addEventListener("click", () => run(async () => {
  if (phase === "captcha") showChallenge(await post("captcha/create", request), "captcha");
  else showChallenge((await post("email/resend", challengePayload())).mailChallenge, "email");
}));
document.querySelector("#edit").addEventListener("click", showIdentity);
window.addEventListener("hashchange", showIdentity);
google.addEventListener("click", () => run(async () => {
  const result = await post("oauth/google/start", {link:false});
  const destination = new URL(result.url);
  if (destination.origin !== "https://accounts.google.com") throw new Error("Не удалось открыть вход через Google.");
  sessionStorage.setItem("svoy-athlete-auth-flow", flow);
  location.assign(destination.href);
}));
showIdentity();
