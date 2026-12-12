# GLORY PRO 🌑

প্রিমিয়াম ডার্ক স্টাইল স্কোয়াড-অ্যাক্সেস স্টোরফ্রন্ট, মেম্বার ওয়ালেট, কুপন সিস্টেম এবং সম্পূর্ণ অ্যাডমিন কনসোল।

> এটি একটি স্বতন্ত্র Flask + SQLite ওয়েবসাইট। গেম অ্যাকাউন্ট জেনারেটর (`main.py`, `bot.py`) এই প্রজেক্টের ভিতরে নেই — ওয়েবসাইটটি শুধু প্ল্যান, ওয়ালেট, কুপন ও অর্ডার ম্যানেজ করে।

---

## ১. যা যা আছে

### পাবলিক সাইট
- প্রিমিয়াম ডার্ক হিরো, ফিচার, প্রোটোকল, FAQ ও CTA
- ৪ BOT / ৮ BOT / ১২ BOT প্ল্যান কার্ড (ডিফল্ট ৳30 / ৳60 / ৳90, ৩০ দিন) — প্রতিটি প্ল্যানে GLORY accounts, FF GLORY PRO bio
- প্রতিটি প্ল্যানের Telegram অর্ডার বাটন (`https://t.me/HG_CHEAT_VIP`)
- রেসপন্সিভ মোবাইল মেনু, স্ক্রল অ্যানিমেশন, টোস্ট নোটিফিকেশন

### মেম্বার
- Username + password দিয়ে sign up / sign in
- হেডারে ও ড্যাশবোর্ডে লাইভ ওয়ালেট ব্যালেন্স
- কুপন রিডিম (প্রতি ইউজার একটি কুপন একবারই)
- ব্যালেন্স দিয়ে প্ল্যান কেনা — অর্ডার `pending` থাকে, টাকা সাথে সাথে ওয়ালেট থেকে কাটা হয়
- পেন্ডিং অর্ডার নিজে বাতিল করলে সম্পূর্ণ রিফান্ড
- অর্ডার হিস্ট্রি ও ওয়ালেট ট্রানজেকশন

### অ্যাডমিন
- ডিফল্ট লগইন: **NOBITA / NBA**
- অ্যাডমিন ব্যালেন্স সর্বদা **∞ unlimited**
- নতুন মেম্বার তৈরি (ইচ্ছামতো ওপেনিং ব্যালেন্সসহ)
- মেম্বার ব্যালেন্স যোগ/বিয়োগ, অ্যাকাউন্ট enable/disable
- কুপন তৈরি, কপি, enable/disable, ব্যবহার ও এক্সপায়ারি ট্র্যাকিং
- অর্ডার approve (activate) বা reject (স্বয়ংক্রিয় সম্পূর্ণ রিফান্ড)
- প্ল্যানের দাম, সময়, ট্যাগলাইন, popular/hidden স্ট্যাটাস এডিট
- অ্যাডমিন পাসওয়ার্ড পরিবর্তন

---

## ২. লোকালি চালানো

```bash
cd glory_pro_site
python3 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt

export SECRET_KEY="$(python -c 'import secrets; print(secrets.token_hex(32))')"
export ADMIN_USER="NOBITA"
export ADMIN_PASSWORD="NBA"
python app.py
```

তারপর খুলুন: <http://127.0.0.1:5000>

প্রথমবার চালু হলে `instance/glory.db` তৈরি হবে এবং ডিফল্ট অ্যাডমিন সিড হবে।

### দরকারি এনভায়রনমেন্ট ভেরিয়েবল

| Variable | ডিফল্ট | কাজ |
|---|---|---|
| `SECRET_KEY` | অটো-জেনারেটেড `instance/.secret_key` | সেশন সাইনিং; প্রোডাকশনে অবশ্যই সেট করুন |
| `ADMIN_USER` | `NOBITA` | প্রথম অ্যাডমিন ইউজারনেম |
| `ADMIN_PASSWORD` | `NBA` | প্রথম অ্যাডমিন পাসওয়ার্ড |
| `DATABASE_PATH` | `instance/glory.db` | SQLite ফাইলের পাথ |
| `TELEGRAM_URL` | `https://t.me/HG_CHEAT_VIP` | সব Telegram বাটনের গন্তব্য |
| `COOKIE_SECURE` | `1` যদি `RENDER` থাকে, নাহলে `0` | HTTPS-এ `1` রাখুন |
| `PORT` | `5000` | `python app.py`-এর পোর্ট |
| `SECRET_FILE` | `instance/.secret_key` | অটো সিক্রেট ফাইলের পাথ |

> **জরুরি:** প্রথম লগইনের পরপরই অ্যাডমিন কনসোল → *Change password* দিয়ে `NBA` বদলে ফেলুন।  
> ডিফল্ট অ্যাডমিন শুধু তখনই সিড হয় যখন ডেটাবেসে কোনো admin নেই। তাই পুরনো ডেটাবেসে `ADMIN_PASSWORD` বদলালে কিছু হবে না — পাসওয়ার্ড বদলাতে হবে কনসোল থেকে, অথবা লোকাল ডেটাবেস রিসেট করতে হবে (ডেটা মুছে যাবে)।

---

## ৩. অ্যাডমিন ব্যবহার

1. হোমপেজের **Sign in** → `NOBITA` / `NBA`
2. লগইন হলে সরাসরি **Command Center** খুলবে
3. **Users** → *New member* দিয়ে ইউজার তৈরি করুন বা *Balance* দিয়ে টাকা যোগ/বিয়োগ করুন
4. **Coupons** → অ্যামাউন্ট ও ব্যবহার-সীমা দিয়ে কুপন তৈরি করুন
   - `Max uses = 0` মানে আনলিমিটেড ব্যবহার
   - তবে প্রতিটি মেম্বার একটি কুপন একবারই রিডিম করতে পারবে
   - মেয়াদ শেষ বা disable করা কুপন কাজ করবে না
5. **Orders** → পেন্ডিং অর্ডার *Approve* করুন, অথবা *Refund* দিয়ে বাতিল করুন
6. **Plans** → দাম/দিন/ট্যাগলাইন এডিট করুন; শুধু একটি প্ল্যান “Most popular” থাকতে পারে

### কেনার ফ্লো

```
মেম্বার sign up
   → অ্যাডমিন/কুপন থেকে ওয়ালেটে ব্যালেন্স
   → প্ল্যানে “Pay ৳… with wallet”
   → অর্ডার pending + ব্যালেন্স কাটা
   → Telegram-এ অর্ডার নম্বর পাঠানো
   → অ্যাডমিন Approve
   → মেম্বার activated
```

অ্যাডমিন Reject করলে অথবা মেম্বার নিজে Cancel করলে সম্পূর্ণ টাকা ওয়ালেটে ফিরে যায়।

---

## ৪. ডিপ্লয়

### Render (সুপারিশকৃত)

`render.yaml` আছে। ধাপ:

1. এই ফোল্ডারটি GitHub-এ পুশ করুন
2. Render Dashboard → **New → Blueprint** → রিপো সিলেক্ট করুন
3. `ADMIN_PASSWORD` সিক্রেটটি ড্যাশবোর্ডে বসান
4. ডিপ্লয় শেষে `https://<service>.onrender.com` খুলুন

`render.yaml`-এ ১ GB persistent disk (`/var/data`) ও `DATABASE_PATH=/var/data/glory.db` দেওয়া আছে, তাই Redeploy-তেও ইউজার/ওয়ালেট ডেটা থাকে। Render-এর persistent disk পেইড ইনস্ট্যান্সে চলে; Free plan-এ ডিস্ক না দিলে প্রতিবার ডিপ্লয়ে ডেটাবেস রিসেট হবে।

### Railway

`Procfile` আছে:

```
web: gunicorn app:app --bind 0.0.0.0:$PORT --workers 1 --threads 4 --timeout 60
```

Railway-তে:
- Volume তৈরি করে `/data`-তে মাউন্ট করুন
- `DATABASE_PATH=/data/glory.db` সেট করুন
- `SECRET_KEY`, `ADMIN_USER`, `ADMIN_PASSWORD`, `COOKIE_SECURE=1` সেট করুন

### VPS / অন্যান্য

```bash
gunicorn app:app --bind 127.0.0.1:8000 --workers 1 --threads 4
```

সামনে nginx + HTTPS রাখুন। SQLite ফাইলটি নিয়মিত ব্যাকআপ করুন।

> Railway-এর আগের workspace limit বা Render অ্যাকাউন্ট অ্যাক্সেসের সমস্যা এই ZIP-এর ভিতরের সমস্যা নয় — প্ল্যাটফর্ম অ্যাকাউন্ট থেকে ঠিক করতে হবে।

---

## ৫. টেস্ট

```bash
cd glory_pro_site
python -m unittest discover -s tests -v
```

১২টি অফলাইন টেস্ট আছে: auth, CSRF, কুপন লিমিট/এক্সপায়ারি, অর্ডার approve/refund, ব্যালেন্স কন্ট্রোল, প্ল্যান আপডেট, অ্যাডমিন পাসওয়ার্ড ইত্যাদি। টেস্টগুলো টেম্পোরারি SQLite ডেটাবেস ব্যবহার করে; আসল `instance/glory.db` স্পর্শ করে না।

---

## ৬. ফাইল স্ট্রাকচার

```
glory_pro_site/
├── app.py                  # Flask app + সব API
├── schema.sql              # SQLite schema
├── requirements.txt
├── Procfile
├── render.yaml
├── README.md
├── static/
│   ├── css/                # core, home, pages, responsive
│   ├── js/                 # core.js, app.js, admin.js
│   └── favicon.svg
├── templates/
│   └── index.html          # storefront + dashboard + admin
└── tests/
    └── test_app.py
```

রানটাইমে তৈরি হয়:

```
instance/glory.db           # ইউজার, ওয়ালেট, কুপন, অর্ডার
instance/glory.db-wal
instance/glory.db-shm
instance/.secret_key        # SECRET_KEY না দিলে
```

এই ফাইলগুলো ZIP বা Git-এ দেওয়া হয়নি। `DATABASE_PATH` বদলে অন্য জায়গায় রাখতে পারেন।

---

## ৭. সিকিউরিটি নোট

- পাসওয়ার্ড PBKDF2-SHA256 হ্যাশ হিসেবে রাখা হয়
- HttpOnly + SameSite session cookie, লগইনে সেশন রিফ্রেশ
- সব POST/PUT API-তে CSRF টোকেন
- Login/signup rate limiting (মেমোরিতে)
- CSP, `X-Frame-Options`, `nosniff`, Referrer/Permissions policy
- অ্যাডমিন API আলাদা role check করে
- SQL সব জায়গায় প্যারামিটারাইজড
- কুপন/ব্যালেন্স/অর্ডার পরিবর্তন SQLite ট্রানজেকশনে হয়
- কোনো গেম অ্যাকাউন্ট বা পাসওয়ার্ড এই সাইটে রাখা হয় না

এটি Garena / Free Fire-এর অফিসিয়াল সার্ভিস নয়। ব্যবহারকারীর নিজের দায়িত্বে ব্যবহার করতে হবে।

---

## ৮. কাস্টমাইজ

- **প্ল্যানের দাম/দিন:** অ্যাডমিন → Plans
- **Telegram লিংক:** `TELEGRAM_URL` env, অথবা `app.py`-এর `DEFAULT_TELEGRAM`
- **রং/ফন্ট:** `static/css/core.css` (`:root` ভেরিয়েবল)
- **হিরো/টেক্সট:** `templates/index.html`
- **নতুন কুপন কোড:** অ্যাডমিন → Coupons → Generate

Made for the dark. 🌑
