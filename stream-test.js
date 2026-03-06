const https = require('https');

https.get('https://www.youtube.com/@HaberturkTV/live', (res) => {
    let data = '';
    res.on('data', chunk => data += chunk);
    res.on('end', () => {
        const match = data.match(/"videoId":"([a-zA-Z0-9_-]{11})"/);
        if (match) {
            console.log('Haberturk YouTube Live ID:', match[1]);
        } else {
            console.log('Not found');
        }
    });
}).on('error', err => console.log('Error:', err.message));
