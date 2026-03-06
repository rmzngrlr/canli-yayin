const https = require('https');

https.get('https://www.youtube.com/@HaberturkTV/streams', (res) => {
    let data = '';
    res.on('data', chunk => data += chunk);
    res.on('end', () => {
        // Look for typical YouTube live stream markers
        const videoIds = new Set([...data.matchAll(/"videoId":"([a-zA-Z0-9_-]{11})"/g)].map(m => m[1]));
        console.log('Video IDs found:', Array.from(videoIds));
    });
}).on('error', err => console.log('Error:', err.message));
