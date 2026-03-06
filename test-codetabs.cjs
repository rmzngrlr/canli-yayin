const https = require('https');

async function testFetch() {
    const url = 'https://ciner.daioncdn.net/haberturktv/haberturktv.m3u8?app=c98ab0b0-50cc-495b-bb37-778e91f5ff5b&ce=3';
    const proxyUrl = `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(url)}`;

    try {
        const response = await fetch(proxyUrl);
        console.log('Status:', response.status);
        console.log('CORS:', response.headers.get('access-control-allow-origin'));
        console.log('Content-Type:', response.headers.get('content-type'));
        if (response.ok) {
            console.log('Data:', (await response.text()).slice(0, 100));
        }
    } catch (e) {
        console.log('Error:', e.message);
    }
}
testFetch();
