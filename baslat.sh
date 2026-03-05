#!/bin/bash

# Script'in bulundugu dizine gec
cd "$(dirname "$0")"

if [ ! -d "node_modules" ]; then
    echo "node_modules eksik. Kurulum yapiliyor..."
    npm install
fi

npm run dev -- --open --host
