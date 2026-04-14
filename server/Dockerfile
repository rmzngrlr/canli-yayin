FROM node:20-alpine
WORKDIR /app

# Paketleri kopyala ve kur
COPY package.json package-lock.json* ./
RUN npm install

# Kaynak kodları kopyala
COPY . .

# Port 3006
EXPOSE 3006

# Uygulamayı başlat
CMD ["npm", "run", "start"]
