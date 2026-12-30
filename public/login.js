(() => {
  let registering = false;
  const form = document.querySelector("#auth-form");
  const status = document.querySelector("#status");
  const password = document.querySelector("#password");
  const heading = document.querySelector("#heading");
  const subtitle = document.querySelector("#subtitle");
  const submit = document.querySelector("#submit");
  const switchCopy = document.querySelector("#switch-copy");
  const switchButton = document.querySelector("#switch-mode");
  const googleButton = document.querySelector("#google-button");
  const googleHelp = document.querySelector("#google-help");
  let googleEnabled = false;
  const googleErrors = {
    "account-conflict":
      "This Google account is already linked to another LocalDrop account.",
    cancelled: "Google sign-in was canceled.",
    "invalid-state": "Could not verify Google sign-in. Please try again.",
    "not-configured": "Google sign-in is not configured on this server yet.",
    unverified: "Google sign-in requires a verified email address.",
  };
  function render() {
    heading.textContent = registering ? "Create your space." : "Welcome back.";
    subtitle.textContent = registering
      ? "Make one account for your devices and transfers."
      : "Sign in to reach your devices and transfers.";
    submit.innerHTML = registering
      ? "Create account <span>↗</span>"
      : "Sign in <span>↗</span>";
    password.autocomplete = registering ? "new-password" : "current-password";
    switchCopy.textContent = registering
      ? "Already have an account?"
      : "New to LocalDrop?";
    switchButton.textContent = registering ? "Sign in" : "Create an account";
    status.textContent = "";
  }
  switchButton.addEventListener("click", () => {
    registering = !registering;
    render();
  });
  const googleError = new URLSearchParams(location.search).get("google");
  if (googleError)
    status.textContent =
      googleErrors[googleError] || "Google sign-in failed. Try again.";
  googleButton.addEventListener("click", (event) => {
    if (googleEnabled) return;
    event.preventDefault();
    status.textContent = "Google sign-in is not configured on this server yet.";
  });
  googleButton.setAttribute("aria-disabled", "true");
  fetch("/api/auth/google/status")
    .then((response) => response.json())
    .then(({ enabled }) => {
      googleEnabled = Boolean(enabled);
      googleButton.setAttribute("aria-disabled", String(!googleEnabled));
      googleHelp.hidden = googleEnabled;
    })
    .catch(() => {
      googleHelp.hidden = false;
    });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    submit.disabled = true;
    status.textContent = "";
    const endpoint = registering ? "/api/register" : "/api/login";
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: document.querySelector("#email").value,
          password: password.value,
        }),
      });
      const value = await response.json();
      if (!response.ok) throw new Error(value.error || "Could not sign in.");
      location.assign("/");
    } catch (error) {
      status.textContent = error.message || "Could not connect to LocalDrop.";
    } finally {
      submit.disabled = false;
    }
  });
  fetch("/api/me")
    .then((response) => {
      if (response.ok) location.replace("/");
    })
    .catch(() => {});
})();
