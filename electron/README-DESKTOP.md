# تشغيل وتغليف برنامج «ميزان» كتطبيق سطح مكتب (Electron)

## 1. البنية المحلية (بدون سحابة)
- يتم تخزين قاعدة البيانات `mizan-accounting.db` تلقائياً داخل مجلد بيانات المستخدم على الجهاز (`app.getPath('userData')` في Electron أو `./data/mizan-accounting.db` عند التشغيل المباشر).
- يعمل خادم Express المحلي داخل الجهاز نفسه، ويوفر في نفس الوقت بوابة ويب آمنة للوصول إلى التقارير والفواتير عن بُعد.

## 2. خطوات التشغيل على جهازك كـ Desktop App
```bash
npm install
npm run build
npm install -D electron electron-builder
npx electron electron/main.cjs
```

## 3. فتح التقارير والفواتير عن بُعد من الجوال (بدون سحابة)
- **الخيار الأكثر أماناً (شبكة خاصة):** ثبّت **Tailscale** على حاسوب المكتب وجوالك، ثم افتح `http://<tailscale-ip>:3456` من متصفح الجوال.
- **الخيار عبر رابط HTTPS خاص:** ثبّت `cloudflared` ووجّهه إلى `http://127.0.0.1:3456`.

## 4. تفعيل إرسال الفواتير عبر واتساب لاحقاً
أضف بيانات **WhatsApp Business Cloud API** في ملف البيئة على الجهاز:
- `WHATSAPP_ACCESS_TOKEN`
- `WHATSAPP_PHONE_NUMBER_ID`
وسيبدأ الخادم المحلي بإرسال الرسائل المتراكمة في جدول `notification_outbox` تلقائياً.
