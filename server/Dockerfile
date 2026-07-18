FROM node:20-alpine
WORKDIR /app

# curl: YouTube canlı-id çözümlemesi (scrape) için — Node fetch bu IP'de bot
# algılanıyor, gerçek curl normal sayfayı alıyor. (youtube.ts resolveViaScrape)
RUN apk add --no-cache curl

# Paketleri kopyala ve kur
COPY package.json package-lock.json* ./
RUN npm install

# Kaynak kodları kopyala
COPY . .

# Port 3006
EXPOSE 3006

# Uygulamayı başlat
CMD ["npm", "run", "start"]
