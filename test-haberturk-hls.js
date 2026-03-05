async function run() {
    try {
        const proxyUrl = `https://api.codetabs.com/v1/proxy?quest=https://www.haberturk.com/canliyayin`;
        const response = await fetch(proxyUrl);
        const html = await response.text();
        const m = html.match(/(https?:\/\/[^\s"'<]+?\.m3u8[^\s"'<]*)/gi);
        if (!m) return;
        const url = m[0].replace(/\\/g, '');
        console.log("Found:", url);

        const r2 = await fetch(url);
        console.log("Direct status:", r2.status);
        console.log("Direct CORS:", r2.headers.get('access-control-allow-origin'));
        if (r2.ok) {
            console.log("Context:\n", await r2.text());
        }
    } catch (e) { console.error(e) }
}
run();
