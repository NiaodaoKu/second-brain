async function createReminder({ userId, text, reminderId, parseReminderTime, saveReminder }) {
  const parsed = await parseReminderTime(text);
  if (!parsed) return { ok: false, error: 'unparsable_time' };
  if (parsed.recurring === true) return { ok: false, error: 'recurring_unsupported' };
  try {
    await saveReminder({
      reminderId, content: parsed.task, scheduledAt: parsed.scheduledAt, userId,
    });
  } catch (error) {
    console.error('儲存提醒失敗:', error);
    return { ok: false, error: 'save_failed' };
  }
  return { ok: true, task: parsed.task, scheduledAt: parsed.scheduledAt };
}

const DEFAULT_RETRY = { retries: 5, delayMs: 4000, timeoutMs: 20000 };

function buildReminderPrompt(text, nowIso) {
  return `使用者輸入了一句話：「${text}」
這是一句提醒要求。請判斷提醒的「時間」與「事項」。
請以 JSON 格式回傳，必須包含三個欄位：
"scheduledAt": ISO 8601 格式的未來時間字串 (以當前台北時間 ${nowIso} 為基準推算，並回傳包含台北時區 +08:00 偏移量的時間字串，例如 2026-06-16T10:00:00+08:00)。如果沒有指名日期，預設為未來的時間；如果只有日期沒有時間，設為該日 08:00。
"task": 具體要提醒的事情。
"recurring": boolean，使用者要求重複提醒（每天、每週、每個節氣等）時為 true，單次提醒為 false。
只要回傳 JSON 字串即可，不要有 markdown 符號。`;
}

async function parseReminderTime({ gemini, text, nowIso, retry = DEFAULT_RETRY, model = 'gemini-3.1-flash-lite' }) {
  try {
    const response = await gemini({
      model,
      contents: buildReminderPrompt(text, nowIso),
    }, retry.retries, retry.delayMs, retry.timeoutMs);
    const cleaned = response.text.replace(/```json|```/g, '').trim();
    const result = JSON.parse(cleaned);
    if (result.recurring === true || (result.scheduledAt && result.task)) return result;
  } catch (e) {
    console.error('解析提醒失敗:', e);
  }
  return null;
}

async function claimReminder({ db, id, now, sentAt }) {
  const ref = db.collection('reminders').doc(id);
  return db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists) return false;
    const data = snap.data();
    if (data.status === 'sent') return false;
    if (data.scheduled_at.toMillis() > now.getTime()) return false;
    tx.update(ref, { status: 'sent', sent_at: sentAt });
    return true;
  });
}

async function processDueReminders({ listDue, claim, deliver, release }) {
  const due = await listDue();
  let sent = 0;
  let firstError = null;
  for (const r of due) {
    if (r.status === 'sent') continue;
    if (!(await claim(r.id))) continue;
    try {
      await deliver(r);
      sent += 1;
    } catch (err) {
      firstError = firstError || err;
      try {
        await release(r.id);
      } catch (releaseErr) {
        console.error('釋放提醒失敗:', releaseErr);
      }
    }
  }
  if (firstError) throw firstError;
  return sent;
}

module.exports = { createReminder, buildReminderPrompt, parseReminderTime, claimReminder, processDueReminders };
