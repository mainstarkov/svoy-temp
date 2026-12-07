const button = document.querySelector(".coach-site-theme");
const preference = matchMedia("(prefers-color-scheme: dark)");
const key = "svoy-landing-theme";
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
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
  if (document.startViewTransition && !reducedMotion.matches) {
    document.startViewTransition(renderTheme);
  } else {
    renderTheme();
  }
});
preference.addEventListener("change", renderTheme);
renderTheme();
button.hidden = false;

if (!reducedMotion.matches && "IntersectionObserver" in window && Element.prototype.animate) {
  const observer = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      if (reducedMotion.matches || target.contains(document.activeElement)) continue;
      target.animate(
        [{ transform: "translateY(14px)", opacity: 0.65 }, { transform: "none", opacity: 1 }],
        { duration: 420, easing: "cubic-bezier(.2, 0, 0, 1)" },
      );
    }
  }, { threshold: 0.12 });

  document.querySelectorAll(
    ".coach-landing-copy, .coach-landing-steps li, .coach-landing-bottom, .coach-landing-faq, .coach-landing-start",
  ).forEach(section => observer.observe(section));
}
