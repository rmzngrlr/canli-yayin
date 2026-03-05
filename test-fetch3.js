const fetch = require('node-fetch');
async function run() {
    try {
        const url = 'https://www.haberturk.com/canliyayin';
        const proxyUrl = `https://api.allorigins.win/get?url=${encodeURIComponent(url)}`;
        const response = await fetch(proxyUrl);
        const data = await response.json();
        const html = data.contents;
        const m3u8Regex = /(https?:\/\/[^\s"'<]+?\.m3u8[^\s"'<]*)/gi;
        const matches = html.match(m3u8Regex);

        if (matches) {
            const m3u8_url = matches[0].replace(/\\/g, '');
            console.log("Found URL:", m3u8_url);

            // Try fetching m3u8 directly to see if it gives 403
            const r2 = await fetch(m3u8_url);
            console.log("Direct Fetch Status:", r2.status);

            // Try via proxy
            const r3 = await fetch(`https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(m3u8_url)}`);
            console.log("Proxy Fetch Status:", r3.status);
        }
    } catch (e) {
        console.error(e);
    }
}
run();
