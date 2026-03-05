async function run() {
    try {
        const fetch = require('node-fetch');
        const url = 'https://ciner-live.daioncdn.net/haberturktv/haberturktv_1080p-1772710150000.ts';
        console.log("Direct status:", (await fetch(url)).status);
        console.log("Proxy status:", (await fetch(`https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(url)}`)).status);
    } catch (e) { console.error(e) }
}
run();
