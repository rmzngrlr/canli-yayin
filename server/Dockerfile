FROM node:20-alpine
WORKDIR /app

# curl: YouTube canlı-id çözümlemesi (scrape) için — Node fetch bu IP'de bot
# algılanıyor, gerçek curl normal sayfayı alıyor. (youtube.ts resolveViaScrape)
# ffmpeg + yt-dlp: [TEMİZ KAYIT] sunucu-taraflı klip (routes/record.ts). ffmpeg HLS'i
# -c copy ile remux eder (CPU hafif); yt-dlp YouTube canlı akış URL'sini çözer. yt-dlp
# alpine community paketi musl uyumludur (statik yt-dlp_linux binary'si glibc ister, alpine'da ÇALIŞMAZ).
RUN apk add --no-cache curl ffmpeg yt-dlp

# Paketleri kopyala ve kur
COPY package.json package-lock.json* ./
RUN npm install

# Kaynak kodları kopyala
COPY . .

# Port 3006
EXPOSE 3006

# Uygulamayı başlat
CMD ["npm", "run", "start"]
