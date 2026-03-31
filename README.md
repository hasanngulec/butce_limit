# Netsis Dinamik Bütçe Takip Prototipi

Bu prototip üç parçadan oluşur:

1. `data.xlsx` dosyasını ham haliyle Supabase'e aktarır.
2. Elle girilen giderleri Netsis veri girişi gibi kaydeder.
3. Dashboard'u canlı günceller ve sarı / kırmızı durumda e-posta yollar.

## Kurulum

1. Supabase SQL Editor içinde [`supabase/schema.sql`](/Users/hasangulec/Desktop/buyukkarci/gider_uyari/supabase/schema.sql) dosyasını çalıştırın.
2. `.env.example` dosyasını `.env` olarak kopyalayın ve değerleri doldurun.
3. Gerekirse `manager_recipients` tablosuna alıcı e-postalarını ekleyin. İsterseniz `ALERT_TO_EMAILS` ile de geçici alıcı tanımlayabilirsiniz.
4. Sunucuyu başlatın:

```bash
npm start
```

5. Tarayıcıda `http://localhost:3000` adresini açın.
6. Arayüzde `Excel'i Supabase'e aktar` düğmesine basın.
7. Manuel gider girişleri yaparak sarı / kırmızı eşikleri test edin.

## Ortam Değişkenleri

- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `RESEND_API_KEY`
- `ALERT_FROM_EMAIL`
- `ALERT_TO_EMAILS`
- `APP_HOST`
- `APP_PORT`
- `APP_TIMEZONE`

## Notlar

- Excel importu ham veriyi `powerbi_import_batches` ve `powerbi_import_rows` tablolarına yazar.
- Uygulama, dashboard için `powerbi_budget_rows` görünümünü kullanır.
- Manuel gider girişi `manual_expense_entries` tablosuna gider.
- Mail logları `alert_events` tablosunda tutulur.
- Realtime için `manual_expense_entries`, `powerbi_import_batches` ve `alert_events` tabloları yayına eklenir.
- `ALERT_FROM_EMAIL` alanı Resend içinde doğrulanmış bir domaine ait olmalıdır. `hotmail.com`, `gmail.com` gibi public alan adları gönderici adresi olarak kullanılamaz.
