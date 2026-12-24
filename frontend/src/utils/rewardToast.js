/**
 * Displays at most one concise celebratory toast for backend-computed reward payloads.
 * Avoids notification spam while recognizing meaningful XP, comebacks, level-ups, and achievements.
 */
export function notifyRewards(toast, rewards, fallbackMessage) {
  if (!toast) return;
  if (!rewards || (!rewards.xp_awarded && !(rewards.newly_unlocked?.length > 0) && !rewards.leveled_up)) {
    if (fallbackMessage) toast.success(fallbackMessage);
    return;
  }

  const unlocked = rewards.newly_unlocked || [];
  const xp = Number(rewards.xp_awarded || 0);

  if (unlocked.length === 1) {
    toast.success(`Unlocked "${unlocked[0].title}"${xp > 0 ? ` · +${xp} XP` : ''}`);
    return;
  }
  if (unlocked.length > 1) {
    toast.success(`${unlocked.length} achievements unlocked${xp > 0 ? ` · +${xp} XP` : ''}`);
    return;
  }
  if (rewards.leveled_up) {
    toast.success(`Level ${rewards.level} reached!${xp > 0 ? ` · +${xp} XP` : ''}`);
    return;
  }
  if (rewards.comeback && xp > 0) {
    toast.success(`Welcome back! Comeback bonus +${xp} XP`);
    return;
  }
  if (xp > 0) {
    toast.success(fallbackMessage ? `${fallbackMessage} · +${xp} XP` : `+${xp} XP earned`);
    return;
  }
  if (fallbackMessage) toast.success(fallbackMessage);
}
