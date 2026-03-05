async function run() {
    try {
        const url = 'https://www.haberturk.com/canliyayin';
        // const proxyUrl = `https://api.allorigins.win/get?url=${encodeURIComponent(url)}`;
        const proxyUrl = `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(url)}`;
        const response = await fetch(proxyUrl);
        const html = await response.text();
        const m3u8Regex = /(https?:\/\/[^\s"'<]+?\.m3u8[^\s"'<]*)/gi;
        const matches = html.match(m3u8Regex);
        console.log("Bulunanlar:", matches);
    } catch (e) {
        console.error(e);
    }
}
run();
