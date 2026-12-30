/* StreamSync side panel — Friends tab controls: save-current-room and
 * refresh-rooms buttons. Extracted from bindTabsAndLists in panel.js (the
 * friends list rendering itself lives in panel-room.js); loaded as a classic
 * script before panel.js. */
'use strict';

function bindFriendsControls() {
  $('save-current').addEventListener('click', async () => {
    const res = await send('streamsync:saveRoom');
    if (res && res.error) flashStatus($('friends-empty'), String(res.error), true);
    else {
      flashStatus($('friends-empty'), 'Room saved.');
      await refresh();
    }
  });
  $('refresh-rooms').addEventListener('click', async () => {
    await send('streamsync:refreshRooms');
    await refresh();
  });
}
