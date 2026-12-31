/** Someone who comes back from paying or authorizing, or to update, sees only that. Said before anything is drawn, so the rest never flashes. */
if (/[?&](maj|paiement|refus)=/.test(location.search) || /^#(licence=|[\w-]{32}$)/.test(location.hash)) document.documentElement.dataset.seul = ''
