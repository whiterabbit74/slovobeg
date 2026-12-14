# Озвучка слов (ElevenLabs)

Клипы лежат в `public/assets/voice/{en,ru}/<concept id>.mp3` и `_hello.mp3`. Модель `eleven_multilingual_v2`:
английские слова — Jessica, русские — Oleg, приветствие на английском — Liam. Всего 146 клипов, около 970 символов.

Запускать из корня проекта. Генератор пропускает готовые файлы, поэтому повторный запуск ничего не тратит:

    npx tsx tools/voice/jobs.ts
    XI_KEY=$(security find-generic-password -s <сервис> -a <аккаунт> -w) python3 -I tools/voice/gen.py tools/voice/jobs.json

Ключ берётся только из Keychain, в файлы не пишется.
