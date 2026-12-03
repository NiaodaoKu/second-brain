function isAllowedPushEndpoint(endpoint) {
  if (typeof endpoint !== 'string' || endpoint.length > 1000) return false;
  try {
    const url = new URL(endpoint);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
    const host = url.hostname;
    return host === 'fcm.googleapis.com' || host === 'updates.push.services.mozilla.com' ||
      host.endsWith('.push.apple.com') || host.endsWith('.notify.windows.com');
  } catch {
    return false;
  }
}

function isLateReminder({ scheduledAtMs, now }) {
  return now.getTime() - scheduledAtMs > 2 * 60 * 1000;
}

function buildReminderPayload({ reminder, now }) {
  return {
    title: reminder.content,
    body: isLateReminder({ scheduledAtMs: reminder.scheduled_at_ms, now }) ? '延遲送達' : '',
    url: '/#todo',
    tag: reminder.id,
  };
}

function buildBriefingPayload({ reportDate }) {
  const [, month, day] = reportDate.split('-');
  return {
    title: '今日情報已更新',
    body: `${Number(month)}/${Number(day)} 的新聞重點已整理好`,
    url: '/#briefing',
    tag: 'briefing-' + reportDate,
  };
}

function buildSolarTermPayload({ name, date }) {
  return {
    title: '今天是' + name,
    body: '',
    url: '/#todo',
    tag: 'solar-term-' + date,
  };
}

async function sendPushToUser({ userId, payload, getSubscriptions, removeSubscription, sendNotification }) {
  const counts = { sent: 0, removed: 0, failed: 0 };
  let subscriptions;
  try {
    subscriptions = await getSubscriptions(userId);
  } catch (error) {
    console.error('讀取推播訂閱失敗:', error);
    counts.failed++;
    return counts;
  }
  for (const sub of subscriptions) {
    const endpoint = sub?.endpoint;
    try {
      if (!isAllowedPushEndpoint(endpoint)) {
        await removeSubscription(userId, endpoint);
        counts.removed++;
        continue;
      }
      await sendNotification(sub, payload);
      counts.sent++;
    } catch (error) {
      if (error?.statusCode === 404 || error?.statusCode === 410) {
        try {
          await removeSubscription(userId, endpoint);
          counts.removed++;
        } catch (removeError) {
          console.error('移除失效推播訂閱失敗:', removeError);
          counts.failed++;
        }
      } else {
        console.error('推播發送失敗:', error);
        counts.failed++;
      }
    }
  }
  return counts;
}

module.exports = { isAllowedPushEndpoint, isLateReminder, buildReminderPayload, buildBriefingPayload, buildSolarTermPayload, sendPushToUser };
