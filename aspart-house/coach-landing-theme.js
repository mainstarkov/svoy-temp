const button = document.querySelector(".coach-site-theme");
const preference = matchMedia("(prefers-color-scheme: dark)");
const key = "svoy-landing-theme";
let theme;
try { theme = localStorage.getItem(key); } catch {}

function renderTheme() {
  const dark = theme === "dark" || (theme !== "light" && preference.matches);
  document.documentElement.dataset.landingTheme = dark ? "dark" : "light";
  button.setAttribute("aria-pressed", String(dark));
  button.textContent = dark ? "☀" : "☾";
}

button.addEventListener("click", () => {
  theme = document.documentElement.dataset.landingTheme === "dark" ? "light" : "dark";
  try { localStorage.setItem(key, theme); } catch {}
  renderTheme();
});
preference.addEventListener("change", renderTheme);
renderTheme();
button.hidden = false;
