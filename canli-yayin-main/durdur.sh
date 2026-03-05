#!/bin/bash

if ! command -v lsof &> /dev/null
then
    echo "Hata: lsof bulunamadi. Lutfen 'sudo apt install lsof' komutunu calistirin."
    exit 1
fi

PID=$(lsof -t -i:3005)

if [ -z "$PID" ]; then
    echo "3005 portunda calisan islem bulunamadi."
else
    echo "Islem durduruluyor (PID: $PID)..."
    kill $PID
    if [ $? -eq 0 ]; then
        echo "Basariyla durduruldu."
    else
        echo "Durdurma basarisiz oldu. Zorla durduruluyor..."
        kill -9 $PID
        echo "Zorla durduruldu."
    fi
fi
