const https = require('https');

async function debugHls() {
    console.log("Fetching haberturk.com/canliyayin...");
    const proxyUrl = `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent('https://www.haberturk.com/canliyayin')}`;

    try {
        const response = await fetch(proxyUrl);
        const html = await response.text();
        const m = html.match(/(https?:\/\/[^\s"'<]+?\.m3u8[^\s"'<]*)/gi);
        if (!m) {
            console.log("No m3u8 found in HTML!");
            return;
        }

        let m3u8Url = m[0].replace(/\\/g, '');
        console.log("Found m3u8 URL:", m3u8Url);

        // Now test the m3u8 through the codetabs proxy like hls.js does
        console.log("\nTesting m3u8 through codetabs proxy...");
        const m3u8ProxyUrl = `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(m3u8Url)}`;
        const m3u8Response = await fetch(m3u8ProxyUrl);
        console.log('Status:', m3u8Response.status);
        console.log('Content-Type:', m3u8Response.headers.get('content-type'));

        const m3u8Data = await m3u8Response.text();
        console.log('--- m3u8 contents ---');
        console.log(m3u8Data);
        console.log('---------------------');

        // Are the inner stream URLs absolute or relative?
        // If relative, hls.js using a proxy base URL might fail to resolve them.
    } catch (e) {
        console.log('Error:', e.message);
    }
}
debugHls();
