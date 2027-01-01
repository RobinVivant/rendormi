/** Someone who comes back from authorizing, or to update, sees only that. Said before anything is drawn, so the rest never flashes. */
if (/[?&](maj|refus)=/.test(location.search) || /^#[\w-]{32}$/.test(location.hash)) document.documentElement.dataset.seul = ''
