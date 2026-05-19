import fs from 'fs';

const appCssPath = 'src/App.css';
const cssContent = fs.readFileSync(appCssPath, 'utf8');

if (cssContent.includes('.scrollable-grid-container .video-cell {') &&
    cssContent.includes('display: block;') &&
    cssContent.includes('aspect-ratio: 16 / 9;')) {
    console.log("CSS looks correct for portrait focus mode small cells.");
} else {
    console.log("CSS verification failed.");
}

if (cssContent.includes('grid-auto-rows: max-content;')) {
    console.log("CSS grid-auto-rows is max-content.");
} else {
    console.log("CSS grid-auto-rows check failed.");
}
