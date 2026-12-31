// The seller's details are a setting of the site, so that sales cannot open without them.
const { seller } = await fetch('/possible').then((r) => r.json())
if (seller) document.getElementById('seller').textContent = seller
