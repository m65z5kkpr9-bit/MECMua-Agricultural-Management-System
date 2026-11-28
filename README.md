**https://mec-mua-agricultural-management-system.replit.app**
# MECMua Agricultural Management System

MECMua is a smart agricultural management dashboard developed to digitally monitor, analyze, and optimize agricultural operations. The project visualizes land data on a map for different agricultural regions, fetches live meteorological data, analyzes soil conditions, and simulates drone-based agricultural operations. It provides a single-page web interface offering decision support for farmers, field managers, and agricultural teams.

## About the Project

In agricultural fields, this system aims to:
- increase land productivity,
- monitor soil and weather conditions,
- enable more informed irrigation and spraying decisions,
- visualize drone-based agricultural operations,
- optimize operations with the help of automation rules.

The project is a frontend-only application operating with user interface and simulation logic. It does not include a real database or backend server infrastructure; data flow is provided via external open APIs.

## Key Features

- **Regional agricultural data**
  - Custom agricultural profiles for Central Anatolia, Mediterranean, Aegean, Black Sea, and Eastern Anatolia
  - Field area size, soil type, current crop, NDVI value, and yield increase metrics

- **Map-based field view**
  - Map representing the field built with Leaflet
  - Area coordinates and field boundaries
  - Flight path and drone movement simulation

- **Live meteorology and soil analysis**
  - Open-Meteo forecast data for current weather, surface soil moisture, daily precipitation, and FAO reference evapotranspiration
  - Daily water-balance and irrigation recommendations, including night-time irrigation in hot conditions
  - ISRIC SoilGrids pH, nitrogen, clay, and sand data, with a regional-profile pH fallback

- **Smart recommendations and automation**
  - Live irrigation and spraying recommendations based on weather conditions
  - Three-year crop rotation based on 2021–2025 ERA5-Land rainfall/frost history and SoilGrids soil properties
  - Automation rules based on temperature, humidity, and wind thresholds
  - Safe operating conditions for autonomous drone operations

- **Supabase accounts and saved fields**
  - Browser-based email sign-up/sign-in with Supabase Auth
  - Save a selected field, its GeoJSON boundary, and its generated rotation analysis to `user_fields`
  - Restore saved fields, map boundaries, and analysis snapshots from a user-specific list

- **Drone simulation**
  - Visual representation of drone movements over the field
  - Flight progress percentage, battery status, and operational output

- **PDF report export**
  - Exporting the visually prepared analysis page in a printable PDF format

## Technologies

- HTML5
- CSS3
- JavaScript
- Leaflet.js
- Open-Meteo API
- ISRIC SoilGrids REST API
- Lucide Icons

## Usage

1. Clone the repository.
2. Ensure the existing Supabase `user_fields` table matches the app's column schema, then run `supabase-rls.sql` in the SQL Editor. Add localhost and the deployed app URL to Supabase Auth's allowed redirect URLs. The browser uses a publishable key; row-level security is required to keep records private.
3. Serve the project over HTTP/HTTPS (for example, run `python3 -m http.server 8000` in the project folder); browser API requests may be blocked when opening the HTML directly as `file://`.
4. Open `http://localhost:8000/index.html`. Weather and rotation analysis work in demo mode without signing in. Sign in to save or restore user-specific fields.
5. Change the region, enter coordinates, or click the map to refresh the forecast, climate history, and soil analysis for that location. Pilot regions remain available in the selector.
6. You can start the drone simulation, manage automation rules, and export the page as a PDF.

## Project Structure

- `index.html`
  - Complete user interface design
  - Stylesheets
  - Map, interface, and analysis logic
- `agronomy-data.js`
  - Keyless Open-Meteo forecast/archive and ISRIC SoilGrids services
- `auth-service.js`
  - Supabase Auth and user-scoped `user_fields` access
- `supabase-rls.sql`
  - Row-level security policies required for private saved fields
- `operator-panel.html`
  - Standalone simulated drone operator panel

## References / Data Sources

- **Open-Meteo API**
  - https://open-meteo.com/
  - Forecast API: current weather, hourly soil moisture, daily precipitation, and ET₀.
  - Archive API: daily ERA5-Land rainfall and minimum temperatures for 2021–2025.

- **ISRIC SoilGrids REST API**
  - https://rest.isric.org/
  - Used for 0–5 cm soil pH, nitrogen, clay, and sand estimates; no API key is required.

- **Supabase**
  - https://supabase.com/docs
  - Provides browser-based authentication and per-user saved-field storage; `supabase-rls.sql` enforces ownership in the database.

- **Leaflet**
  - https://leafletjs.com/
  - Used for map rendering and visualizing land coordinates.

- **ArcGIS World Imagery**
  - https://www.arcgis.com/
  - Used as the map background layer.

- **Google Fonts**
  - https://fonts.google.com/
  - Used for typography design and modern interface appearance.

- **Lucide Icons**
  - https://lucide.dev/
  - Used for symbol and icon design.
  NASA POWER API (Prediction Of Worldwide Energy Resources)
https://power.larc.nasa.gov/
Used for satellite-derived solar radiation, agroclimatology parameters, and surface meteorological baseline data across regional agricultural profiles.
Esri / NASA ArcGIS World Imagery & Earth Observation Layers
https://www.arcgis.com/
Used for high-resolution satellite base mapping, terrain visualization, and geospatial field boundary rendering.

## Project Team

- **Muhammed Emrecan ÖZTÜRK** – Project Lead / Interface and Architecture
- **Mert KUMANDAŞ** – Mapping and Data Visualization
- **Muhammed Ali ÖZDEMİR** – Agricultural Data Analysis and Autonomous Logic
- **Can KUMANDAŞ** – UI/UX and Design
- **Salih TÜRKER** – Reporting, Testing, and Documentation

## Development Purpose

MECMua is designed as a solution that digitalizes modern agricultural operations and makes agricultural decisions more efficient. The project serves as a strong reference application for land-based decision support systems and can be expanded in the future with real sensor data, database integration, and mobile application support.


**TÜRKÇE**













MECMua Agricultural Management System

MECMua, tarım operasyonlarını dijital olarak izleme, analiz etme ve optimize etme amacıyla geliştirilen akıllı bir tarım yönetim panelidir. Proje, farklı tarım bölgeleri için arazi verilerini harita üzerinde görselleştirir, canlı meteorolojik verileri çeker, toprak koşullarını analiz eder ve drone tabanlı tarım operasyonlarını simüle eder. Çiftçiler, saha yöneticileri ve tarım ekipleri için karar destek sağlayan tek sayfalık bir web arayüzü sunar.

Proje Hakkında

Bu sistem, tarım alanlarında:
- arazi verimliliğini artırmayı,
- toprak ve hava koşullarını takip etmeyi,
- sulama ve ilaçlama kararlarını daha bilinçli almaya,
- drone tabanlı tarım operasyonlarını görselleştirmeyi,
- otomasyon kuralları yardımıyla operasyonları optimize etmeyi hedefler.

Proje, yalnızca kullanıcı arayüzü ve simülasyon mantığı ile çalışan bir frontend uygulamasıdır. Gerçek veritabanı veya arka plan sunucu altyapısı içermemektedir; veri akışı, dış kaynaklı açık API’ler üzerinden sağlanmaktadır.

Öne Çıkan Özellikler

- Bölgesel tarım verileri
  - İç Anadolu, Akdeniz, Ege, Karadeniz ve Doğu Anadolu için özel tarım profilleri
  - Alan büyüklüğü, toprak tipi, mevcut ürün, NDVI değeri ve verim artışı bilgileri

- Harita tabanlı arazi görünümü
  - Leaflet kullanılarak tarlayı temsil eden harita
  - Alan koordinatları ve tarla sınırları
  - Uçuş rotası ve drone hareket simülasyonu

- Canlı meteoroloji ve toprak analizi
  - Open-Meteo ile anlık hava, yüzey toprak nemi, günlük yağış ve FAO referans evapotranspirasyonu
  - Günlük su bilançosuna göre sulama açığı ve sıcak havada gece sulaması önerileri
  - ISRIC SoilGrids pH, azot, kil ve kum verileri; SoilGrids erişilemezse bölge profilinden pH yedeği

- Akıllı tavsiye ve otomasyon
  - Hava koşullarına göre canlı sulama ve ilaçlama önerileri
  - 2021–2025 ERA5-Land yağış/don geçmişi ve SoilGrids analizine dayalı 3 yıllık ekim nöbeti
  - Sıcaklık, nem ve rüzgar eşiklerine göre otomasyon kuralları
  - Otonom drone operasyonu için güvenli çalışma koşulları

- Supabase hesapları ve kayıtlı tarlalar
  - Supabase Auth ile tarayıcı üzerinden e-posta kayıt/giriş
  - Seçili tarla, GeoJSON sınırı ve ekim planını `user_fields` tablosuna kaydetme
  - Kullanıcıya özel kayıtlı tarlaları, harita sınırlarını ve analiz anlık görüntülerini geri yükleme

- Drone simülasyonu
  - Tarlada drone hareketlerinin görsel gösterimi
  - Uçuş ilerleme yüzdesi, batarya durumu ve operasyon çıktısı

- PDF rapor çıktısı
  - Görsel olarak hazırlanan analiz sayfasını yazdırılabilir PDF formatında alma

Teknolojiler

- HTML5
- CSS3
- JavaScript
- Leaflet.js
- Open-Meteo API
- ISRIC SoilGrids REST API
- Lucide Icons

Kullanım

1. Repository’yi klonlayın.
2. Supabase’te mevcut `user_fields` tablosunun uygulamadaki kolonlarla eşleştiğini doğrulayın ve SQL Editor’da `supabase-rls.sql` dosyasını çalıştırın. Yerel adresi ve yayınlanan site adresini Supabase Auth izin verilen yönlendirme URL’lerine ekleyin. Tarayıcıda publishable key kullanılır; kayıtların gizliliği için RLS zorunludur.
3. Proje klasöründe `python3 -m http.server 8000` gibi bir komutla HTTP/HTTPS sunucusu başlatın; HTML dosyasını doğrudan `file://` ile açmak tarayıcı CORS kısıtlamaları nedeniyle API çağrılarını engelleyebilir.
4. `http://localhost:8000/index.html` adresini açın. Hava ve münavebe analizi giriş yapmadan demo modunda çalışır; tarla kaydetmek/geri yüklemek için giriş yapın.
5. Bölgeyi değiştirin, koordinat girin veya haritaya tıklayarak yeni konum seçin; tahmin, iklim geçmişi ve toprak analizi otomatik yenilenir. Pilot bölgeler seçim listesinde korunur.
6. Drone simülasyonunu başlatabilir, otomasyon kurallarını yönetebilir ve sayfayı PDF olarak dışarı aktarabilirsiniz.

Yapı

- index.html
  - Tüm arayüz tasarımı
  - Stil dosyaları
  - Harita, arayüz ve analiz mantığı
- agronomy-data.js
  - Open-Meteo tahmin/arşiv ve ISRIC SoilGrids servisleri
- auth-service.js
  - Supabase kimlik doğrulama ve kullanıcıya özel `user_fields` erişimi
- supabase-rls.sql
  - Kayıtlı tarlaların gizliliği için gerekli RLS politikaları
- operator-panel.html
  - Ayrı sayfada çalışan İHA kontrol simülasyonu

Kaynakça / Veri Kaynakları

- Open-Meteo API
  - https://open-meteo.com/
  - Anlık hava, saatlik toprak nemi, günlük yağış ve ET₀ tahmini için kullanılır.
  - Arşiv API'si, 2021–2025 ERA5-Land günlük yağış ve en düşük sıcaklık verilerini sağlar.

- ISRIC SoilGrids REST API
  - https://rest.isric.org/
  - 0–5 cm toprak pH, azot, kil ve kum tahminleri için kullanılır; API anahtarı gerekmez.

- Supabase
  - https://supabase.com/docs
  - Tarayıcı tabanlı kimlik doğrulama ve kullanıcıya özel tarla kaydı sağlar; `supabase-rls.sql` sahiplik kurallarını veritabanında uygular.

- Leaflet
  - https://leafletjs.com/
  - Harita görüntüleme ve arazi koordinatlarının görselleştirilmesi için kullanılmıştır.

- ArcGIS World Imagery
  - https://www.arcgis.com/
  - Harita arka plan katmanı olarak kullanılmıştır.

- Google Fonts
  - https://fonts.google.com/
  - Yazı tipi tasarımı ve modern arayüz görünümü için kullanılmıştır.

- Lucide Icons
  - https://lucide.dev/
  - Simge ve ikon tasarımı için kullanılmıştır.

Proje Ekibi

- Muhammed Emrecan ÖZTÜRK – Proje Lideri / Arayüz ve Mimari
- Mert KUMANDAŞ – Harita ve Veri Görselleştirme
- Muhammed Ali ÖZDEMİR – Tarım Veri Analizi ve Otonom Mantık
- Can KUMANDAŞ – UI/UX ve Tasarım
- Salih TÜRKER – Raporlama, Test ve Dokümantasyon

Geliştirme Amacı

MECMua, modern tarım operasyonlarını dijitalleştiren ve tarımsal kararları daha verimli hale getiren bir çözüm olarak tasarlanmıştır. Proje, araziye dayalı karar destek sistemleri için güçlü bir örnek uygulamadır ve gelecekte gerçek sensör verileri, veritabanı entegrasyonu ve mobil uygulama desteğiyle genişletilebilir.

