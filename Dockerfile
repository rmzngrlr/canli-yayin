# Aşama 1: React / Vite Frontend Uygulamasını Derle
FROM node:20-alpine as build
WORKDIR /app

# Paket dosyalarını kopyala ve kur
COPY package.json package-lock.json ./
RUN npm install

# Kaynak kodları kopyala ve production için derle
COPY . .
RUN npm run build

# Aşama 2: Derlenen dosyaları Nginx ile sun
FROM nginx:alpine
# Özel Nginx ayar dosyamızı kopyala
COPY nginx.conf /etc/nginx/conf.d/default.conf
# Derlenen statik dosyaları Nginx içine at
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
