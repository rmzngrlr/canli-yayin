#!/bin/bash

# Script'in bulundugu dizine gec
cd "$(dirname "$0")"

# Frontend bagimliliklari
if [ ! -d "node_modules" ]; then
    echo "Frontend node_modules eksik. Kurulum yapiliyor..."
    npm install
fi

# Backend bagimliliklari
if [ ! -d "server/node_modules" ]; then
    echo "Backend (server) node_modules eksik. Kurulum yapiliyor..."
    npm install --prefix server
fi

echo "Backend baslatiliyor..."
npm run start --prefix server &

echo "Frontend baslatiliyor..."
npm run dev -- --open --host
