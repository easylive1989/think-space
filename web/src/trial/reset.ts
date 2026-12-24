import { ApiError } from "../api/client";

/** 清空重來: the visitor's data goes, the template comes back; the page starts again from the top */
export async function startOver(): Promise<void> {
  const res = await fetch("/api/trial/reset", { method: "POST", credentials: "same-origin" });
  if (!res.ok) throw new ApiError(res.status, "trial_reset_failed", null);
  location.assign("/");
}
