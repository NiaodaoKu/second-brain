const assert = require('node:assert/strict');
const { listWritableCalendarEvents } = require('../index.js');

const eventCalls = [];
const calendar = {
  calendarList: {
    list: async (options) => {
      assert.equal(options.minAccessRole, 'writer');
      return {
        data: {
          items: [
            { id: 'primary', accessRole: 'owner' },
            { id: 'family', accessRole: 'owner' },
            { id: 'holidays', accessRole: 'reader' },
          ],
        },
      };
    },
  },
  events: {
    list: async (options) => {
      eventCalls.push(options);
      if (options.calendarId === 'primary') {
        return { data: { items: [] } };
      }
      if (!options.pageToken) {
        return {
          data: {
            items: [{ summary: 'Flight CX113', start: { dateTime: '2026-08-03T13:10:00Z' } }],
            nextPageToken: 'family-page-2',
          },
        };
      }
      return {
        data: {
          items: [{ summary: 'Flight CX421', start: { dateTime: '2026-08-03T08:30:00Z' } }],
        },
      };
    },
  },
};

async function run() {
  const events = await listWritableCalendarEvents(
    calendar,
    '2026-08-01T00:00:00+08:00',
    '2026-09-01T00:00:00+08:00'
  );

  assert.deepEqual(events.map(event => event.summary), ['Flight CX421', 'Flight CX113']);
  assert.deepEqual(eventCalls.map(call => call.calendarId), ['primary', 'family', 'family']);
  assert.equal(eventCalls.some(call => call.calendarId === 'holidays'), false);
  assert.equal(eventCalls[2].pageToken, 'family-page-2');
  console.log('calendar query tests passed');
}

run().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
