import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import authRoutes from './routes/auth';
import proxyRoutes from './routes/proxy';
import segmentProxyRoutes from './routes/segmentProxy';
import youtubeRoutes from './routes/youtube';
import presetChannelRoutes from './routes/presetChannels';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3006;

app.use(cors());
app.use(express.json());

app.use('/api/auth', authRoutes);
app.use('/api/stream-proxy', proxyRoutes);
app.use('/api/segment-proxy', segmentProxyRoutes);
app.use('/api/youtube-live', youtubeRoutes);
app.use('/api/preset-channels', presetChannelRoutes);

app.get('/api/health', (req, res) => {
    res.json({ status: 'ok' });
});

app.listen(PORT, () => {
    console.log(`Backend server is running on http://localhost:${PORT}`);
});
