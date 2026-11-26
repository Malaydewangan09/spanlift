import { view } from "./city";
import { $ } from "./shared";

export function startMorning(): void {
  const approve = $<HTMLButtonElement>("#approve"), signed = $("#signed");
  approve.addEventListener("click", () => {
    view.isApproved = true;
    approve.setAttribute("aria-pressed", "true");
    approve.disabled = true;
    signed.innerHTML = `On for everyone.<br><span>Approved by you, ${new Date().toTimeString().slice(0, 5)}</span>`;
    signed.classList.add("is-signed");
  });
}
