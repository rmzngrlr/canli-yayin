#!/bin/bash

if ! command -v lsof &> /dev/null
then
    echo "Hata: lsof bulunamadi. Lutfen sudo apt install lsof komutunu calistirin."
    exit 1
fi

PID_BACKEND=$(lsof -t -i:3006)
if [ -z "$PID_BACKEND" ]; then
    echo "Backend (3006) portunda calisan islem bulunamadi."
else
    echo "Backend durduruluyor (PID: $PID_BACKEND)..."
    kill $PID_BACKEND 2>/dev/null || kill -9 $PID_BACKEND
fi

PID_FRONTEND=$(lsof -t -i:3001)
if [ -z "$PID_FRONTEND" ]; then
    echo "Frontend (3001) portunda calisan islem bulunamadi."
else
    echo "Frontend durduruluyor (PID: $PID_FRONTEND)..."
    kill $PID_FRONTEND 2>/dev/null || kill -9 $PID_FRONTEND
fi

echo "Basariyla durduruldu."
