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
        console.log(matches);
    } catch (e) {
        console.error(e);
    }
}
run();
