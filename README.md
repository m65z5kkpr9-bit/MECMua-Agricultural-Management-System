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

The application has no custom backend server. Supabase provides authentication, assigned-field records, and camera configurations; weather and soil analysis use public APIs. Field-photo notes remain in the current browser's IndexedDB.

## Key Features

- **Regional agricultural data**
  - Custom agricultural profiles for Central Anatolia, Mediterranean, Aegean, Black Sea, and Eastern Anatolia
  - Field area size, soil type, current crop, NDVI value, and yield increase metrics

- **Map-based field view**
  - Map representing the field built with Leaflet
  - Area coordinates and field boundaries
  - Drone scan lines are clipped to assigned GeoJSON parcel boundaries; use **Select Area** to draw a temporary rectangle or polygon
  - **Magic Select** can detect a connected satellite-image color region from a map click; verify the result and edit its vertices, or use manual drawing if imagery access or boundary detection fails
  - Unassigned custom coordinates use a compact ±0.0005° default flight area
  - Assigned cadastral details (province, district, neighborhood, block, and parcel number) appear in the field view and PDF report

- **Live meteorology and soil analysis**
  - Open-Meteo forecast data for current weather, surface soil moisture, daily precipitation, and FAO reference evapotranspiration
  - Daily water-balance and irrigation recommendations, including night-time irrigation in hot conditions
  - ISRIC SoilGrids pH, nitrogen, clay, and sand data, with a regional-profile pH fallback

- **Smart recommendations and automation**
  - Live irrigation and spraying recommendations based on weather conditions
  - Three-year crop rotation based on 2021–2025 ERA5-Land rainfall/frost history and SoilGrids soil properties
  - Automation rules based on temperature, humidity, and wind thresholds
  - Safe operating conditions for autonomous drone operations

- **Supabase accounts and admin-assigned fields**
  - Supabase Auth sign-up with a unique username and sign-in using username or email
  - Admins assign fields to registered accounts through the admin panel
  - Import a single TKGM `.geojson`, `.json`, or `.kml` parcel in the admin panel; its boundary and cadastral details are stored in `geojson_data.properties` without a schema migration
  - Users can view only their assigned fields; field coordinates open the live map and analysis
  - Assigned-field HLS/MJPEG camera streams, watermarked frame downloads, and field-photo capture
  - Photo notes are stored in the current browser's IndexedDB; they are not uploaded to Supabase

- **Assigned-field journal**
  - Signed-in users can add, edit, list, and delete operation records for fields assigned to their account
  - Records support irrigation, pesticide, fertilization, harvest, or other operation types, date, optional amount/unit, and a note
  - Supabase RLS restricts journal access to the assigned field owner and admin visibility

- **Installable PWA shell**
  - Web manifest and app icons enable installation as a standalone PWA
  - A service worker caches only the app shell and local static assets
  - The offline banner explains that weather, soil, sign-in, and journal data require a connection; weather/soil data is never shown as fresh offline data

- **Gemini AI agronomy assistance**
  - Gemini 2.5 Flash photo and daily field analysis run through the authenticated Supabase Edge Function; the Google AI key remains server-side
  - Photo analysis combines the captured field image with available crop, temperature, humidity, and soil moisture context
  - Daily agronomy review uses available soil, NDVI, wind, and water-balance measurements and is included in the printable report

- **Drone simulation**
  - Visual representation of drone movements over the field
  - Flight progress percentage, battery status, and operational output
  - Fleet planner for DJI Agras T50, T40, T25, and XAG P100 Pro, with model-specific tank capacity, maximum flow, spray/spreading width, radar, and nominal area capacity
  - Model-, mode-, and dose-specific liquid/solid product totals, tank-load counts, capacity-based operation time, and scan-line spacing
  - Export the selected parcel or active drone work area as an OGC KML 2.2 boundary file named for the model and field, with model, area, dose, and tank-load details
  - The KML contains a field boundary and operation summary, not an autonomous flight task; confirm import support and create/verify flight and application settings in the supported DJI/XAG app before operation

- **PDF report export**
  - Exporting the visually prepared analysis page in a printable PDF format

## Technologies

- HTML5
- CSS3
- JavaScript
- Leaflet.js and Leaflet.draw
- hls.js for HLS camera streams
- Open-Meteo API
- ISRIC SoilGrids REST API
- Lucide Icons
- Supabase Edge Functions
- Google Gemini 2.5 Flash

## Usage

1. Clone the repository.
2. Ensure Supabase has `user_fields` (`id`, `user_id`, `field_name`, `latitude`, `longitude`, `geojson_data`, `rotation_plan`, `created_at`) and `admin_users` (`user_id`, `email`) tables, then run `supabase-rls.sql` in the SQL Editor. It adds the `user_profiles.username` field and unique index, creates the `resolve_login_email` RPC, adds `user_fields.cameras`, creates the RLS-protected `field_logs` table, and configures row-level security. The username resolver is callable before login and returns the matching email, so usernames should not be treated as secret. Add localhost and the deployed app URL to Supabase Auth's allowed redirect URLs. The browser uses a publishable key; RLS is required to protect assignments and journal records.
   For Duo Sync, re-run `supabase-rls.sql` after pulling updates so the `user_fields` and `field_logs` Realtime publication and private, user-scoped sync-channel policies are installed. Sign in with the same account on both iPhones; field assignments, journal measurements, selected location/telemetry, and AI analysis results sync while both devices are online.
3. Configure and deploy the AI function from the repository root. Store the Google AI key only as a Supabase secret, then deploy the function:

   ```sh
   supabase secrets set GEMINI_API_KEY="YOUR_GEMINI_API_KEY"
   supabase functions deploy gemini-analyze
   ```

   The browser sends the signed-in Supabase access token to the function; it never receives or stores the Gemini key.

## iOS App (Capacitor)

Install the JavaScript dependencies and build the local web assets, then generate and sync the iOS project:

```sh
npm install
npm run build
npx cap add ios
npx cap sync ios
```

For later web changes, run `npm run cap:sync`. Open `ios/App/App.xcworkspace` in Xcode, select a signing team and connected iPhone, then build and run the `App` target.
4. Serve the project over HTTP/HTTPS (for example, run `python3 -m http.server 8000` in the project folder); browser API requests may be blocked when opening the HTML directly as `file://`.
5. Open `http://localhost:8000/index.html`. Weather and rotation analysis work in demo mode without signing in. After registering users, add admin UUID/email rows to `admin_users` manually in Supabase; only those accounts can assign or delete fields.
6. Change the region, enter coordinates, or click the map to refresh the forecast, climate history, and soil analysis for that location. Pilot regions remain available in the selector.
7. Admins can open the assignment panel, select a registered user, import a TKGM GeoJSON/KML parcel or draw its boundary, review the detected cadastral details, and assign the field. Users see assigned cadastral references on the map and in PDF reports. Select a parcel or drone work area, choose DJI Agras T50/T40/T25 or XAG P100 Pro, an application mode and dose to update operation estimates and route spacing, or export the boundary as OGC KML 2.2. KML import support varies by DJI/XAG app/workflow; it is a boundary and operation-summary file, not a flight mission. Verify compatibility, flight path, and application settings in the aircraft's supported control app before operation. An assigned field owner can open **Field Journal** to create, edit, list, or delete operation records. Signed-in users can run photo analysis and generate a daily AI agronomy review; the latter is included in the printable report. The PWA shell can be installed; while offline, it displays an offline banner and does not create offline journal records or claim cached weather/soil data is current. You can also start the drone simulation, manage automation rules, and export the page as a PDF.

## Project Structure

- `index.html`
  - Complete user interface design
  - Stylesheets
  - Map, interface, and analysis logic
- `agronomy-data.js`
  - Keyless Open-Meteo forecast/archive and ISRIC SoilGrids services; image preparation and authenticated Gemini Edge Function requests
- `auth-service.js`
  - Supabase Auth, access-token retrieval for AI calls, admin role checks, assigned-field access, assignments, and field camera updates
- `supabase-rls.sql`
  - Admin-only assignment policies, profile synchronization trigger, and profile backfill
- `supabase/functions/gemini-analyze/index.ts`
  - Authenticated Gemini 2.5 Flash Edge Function; reads `GEMINI_API_KEY` from Supabase secrets
- `operator-panel.html`
  - Standalone simulated drone operator panel
- `manifest.webmanifest` and `service-worker.js`
  - Installable PWA metadata and app-shell caching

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
  - Provides browser-based authentication; `supabase-rls.sql` enforces admin-only assignment/deletion and user-scoped field access.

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

Uygulamanın özel bir backend sunucusu yoktur. Kimlik doğrulama, atanan arazi kayıtları ve kamera ayarları Supabase üzerinden; hava ve toprak analizi herkese açık API’ler üzerinden sağlanır. Saha fotoğrafı notları mevcut tarayıcının IndexedDB alanında kalır.

Öne Çıkan Özellikler

- Bölgesel tarım verileri
  - İç Anadolu, Akdeniz, Ege, Karadeniz ve Doğu Anadolu için özel tarım profilleri
  - Alan büyüklüğü, toprak tipi, mevcut ürün, NDVI değeri ve verim artışı bilgileri

- Harita tabanlı arazi görünümü
  - Leaflet kullanılarak tarlayı temsil eden harita
  - Alan koordinatları ve tarla sınırları
  - Drone tarama çizgileri atanan GeoJSON parsel sınırları içinde kırpılır; **Alan Seç** ile geçici dikdörtgen veya poligon çizilebilir
  - **Sihirli Seçim**, harita tıklamasından bitişik uydu görüntüsü renk bölgesini algılar; sonucu kontrol edip köşeleri düzenleyin, karo/piksel erişimi veya algılama başarısızsa manuel çizimi kullanın
  - Atanmamış özel koordinatlarda ±0.0005° kompakt varsayılan uçuş alanı kullanılır

- Canlı meteoroloji ve toprak analizi
  - Open-Meteo ile anlık hava, yüzey toprak nemi, günlük yağış ve FAO referans evapotranspirasyonu
  - Günlük su bilançosuna göre sulama açığı ve sıcak havada gece sulaması önerileri
  - ISRIC SoilGrids pH, azot, kil ve kum verileri; SoilGrids erişilemezse bölge profilinden pH yedeği

- Akıllı tavsiye ve otomasyon
  - Hava koşullarına göre canlı sulama ve ilaçlama önerileri
  - 2021–2025 ERA5-Land yağış/don geçmişi ve SoilGrids analizine dayalı 3 yıllık ekim nöbeti
  - Sıcaklık, nem ve rüzgar eşiklerine göre otomasyon kuralları
  - Otonom drone operasyonu için güvenli çalışma koşulları

- Supabase hesapları ve yönetici tarafından atanan araziler
  - Benzersiz kullanıcı adıyla kayıt; kullanıcı adı veya e-posta ile Supabase Auth girişi
  - Admin panelinden kayıtlı kullanıcılara arazi atama ve atamaları silme
  - Admin panelinden TKGM `.geojson`, `.json` veya `.kml` parsel dosyası içe aktarma; sınır ve kadastro künyesi ek SQL migration olmadan `geojson_data.properties` içinde saklanır
  - Kullanıcıların yalnızca kendilerine atanmış arazileri ve canlı analizleri görüntülemesi
  - Atanan parselin il/ilçe/mahalle, ada ve parsel bilgilerini harita görünümünde ve PDF raporunda gösterme
  - Atanan parsele HLS/MJPEG kamera ekleme, filigranlı kare indirme ve saha fotoğrafı çekme
  - Fotoğraf notları mevcut tarayıcının IndexedDB alanında saklanır; Supabase'e yüklenmez

- Atanan arazi tarla günlüğü
  - Giriş yapan kullanıcılar kendilerine atanmış tarlalar için işlem kaydı ekleyebilir, düzenleyebilir, listeleyebilir ve silebilir
  - Kayıtlar sulama, ilaçlama, gübreleme, hasat veya diğer türü; tarih; isteğe bağlı miktar/birim ve not alanlarını destekler
  - Supabase RLS tarla günlüğü erişimini atanan arazi sahibine sınırlar

- Kurulabilir PWA kabuğu
  - Manifest ve uygulama ikonları uygulamanın bağımsız PWA olarak kurulmasını sağlar
  - Service worker yalnızca uygulama kabuğunu ve yerel statik dosyaları önbelleğe alır
  - Çevrimdışı banner; hava, toprak, giriş ve günlük verilerinin bağlantı gerektirdiğini açıkça gösterir

- Gemini yapay zeka ziraat desteği
  - Gemini 2.5 Flash fotoğraf ve günlük tarla analizleri, Supabase oturumuyla doğrulanan Edge Function üzerinden çalışır; Google AI anahtarı yalnızca sunucu secret'ında kalır
  - Fotoğraf analizi görüntüyü ürün, sıcaklık, nem ve toprak nemi bağlamıyla değerlendirir
  - Günlük ziraat yorumu mevcut toprak, NDVI, rüzgâr ve su bilançosu ölçümlerini kullanır ve yazdırılabilir rapora eklenir

- Drone simülasyonu
  - Tarlada drone hareketlerinin görsel gösterimi
  - Uçuş ilerleme yüzdesi, batarya durumu ve operasyon çıktısı
  - DJI Agras T50, T40, T25 ve XAG P100 Pro için modele özel tank kapasitesi, maksimum debi, püskürtme/serpme genişliği, radar ve nominal alan kapasitesi
  - Model, uygulama modu ve doza göre sıvı/katı miktarı, tank dolumu, nominal kapasiteye dayalı tahmini süre ve tarama şeridi aralığı
  - Seçili parsel veya aktif drone çalışma alanını model/alan adıyla kaydedilmiş; model, alan, doz ve tank dolumu bilgili OGC KML 2.2 sınır dosyası olarak dışa aktarma
  - KML, parsel sınırı ve operasyon özetidir; otonom uçuş görevi değildir. DJI/XAG uygulamasında içe aktarma desteğini, uçuş rotasını ve uygulama ayarlarını operasyon öncesinde doğrulayın.

- PDF rapor çıktısı
  - Görsel olarak hazırlanan analiz sayfasını yazdırılabilir PDF formatında alma

Teknolojiler

- HTML5
- CSS3
- JavaScript
- Leaflet.js ve Leaflet.draw
- HLS kamera yayınları için hls.js
- Open-Meteo API
- ISRIC SoilGrids REST API
- Lucide Icons
- Supabase Edge Functions
- Google Gemini 2.5 Flash

Kullanım

1. Repository’yi klonlayın.
2. Supabase’te `user_fields` (`id`, `user_id`, `field_name`, `latitude`, `longitude`, `geojson_data`, `rotation_plan`, `created_at`) ve `admin_users` (`user_id`, `email`) tablolarının bulunduğunu doğrulayıp SQL Editor’da `supabase-rls.sql` dosyasını çalıştırın. Dosya `user_profiles.username` sütununu ve benzersiz indeksini, giriş öncesi kullanıcı adını e-postaya çözen `resolve_login_email` RPC’sini, `user_fields.cameras` alanını ve kamera güncelleme RPC’sini ekler; RLS korumalı `field_logs` tarla günlüğü tablosunu ve politikaları kurar; mevcut kullanıcı profillerini de aktarır. Kullanıcı adı çözümleme fonksiyonu eşleşen e-postayı döndürdüğünden kullanıcı adlarını gizli bilgi kabul etmeyin. Yerel ve yayınlanan adresleri Supabase Auth izin verilen yönlendirme URL’lerine ekleyin.
   Duo Sync için `supabase-rls.sql` dosyasını güncelledikten sonra yeniden çalıştırın; bu, `user_fields` ve `field_logs` Realtime yayınını ve kullanıcıya özel gizli senkronizasyon kanalı politikalarını ekler. Her iki iPhone’da da aynı hesapla oturum açıldığında tarla atamaları, günlük ölçümleri, seçili konum/telemetri ve AI analiz sonuçları cihazlar çevrimiçiyken eşitlenir.
3. Google AI API anahtarını yalnızca Supabase secret olarak ekleyip Edge Function’ı yayınlayın:

   ```sh
   supabase secrets set GEMINI_API_KEY="YOUR_GEMINI_API_KEY"
   supabase functions deploy gemini-analyze
   ```

   Tarayıcı, giriş yapan kullanıcının Supabase erişim token’ını fonksiyona gönderir; Gemini anahtarı istemciye aktarılmaz.
4. Proje klasöründe `python3 -m http.server 8000` gibi bir komutla HTTP/HTTPS sunucusu başlatın; HTML dosyasını doğrudan `file://` ile açmak tarayıcı CORS kısıtlamaları nedeniyle API çağrılarını engelleyebilir.
5. `http://localhost:8000/index.html` adresini açın. Hava ve münavebe analizi giriş yapmadan demo modunda çalışır. Kullanıcı kayıtları tamamlandıktan sonra Admin UUID/e-posta satırlarını Supabase’te `admin_users` tablosuna elle ekleyin; yalnızca bu hesaplar arazi atayıp silebilir.
6. Bölgeyi değiştirin, koordinat girin veya haritaya tıklayarak yeni konum seçin; tahmin, iklim geçmişi ve toprak analizi otomatik yenilenir. Pilot bölgeler seçim listesinde korunur.
7. Admin panelinden kullanıcı seçip TKGM GeoJSON/KML parsel dosyası içe aktarabilir veya sınırı çizerek arazi atayabilirsiniz. Dosyadaki kadastro künyesi otomatik doldurulur; kullanıcılar bu bilgileri haritada ve PDF raporunda görür. Seçili parsel veya drone alanı için DJI Agras T50/T40/T25 ya da XAG P100 Pro modelini, uygulama modu ve dozu seçerek sorti/süre hesabını ve rotanın şerit aralığını güncelleyebilir; sınırı OGC KML 2.2 olarak indirebilirsiniz. KML otonom uçuş görevi değil, parsel sınırı ve operasyon özetidir. DJI/XAG uygulamasındaki uyumluluğu, uçuş rotasını ve uygulama ayarlarını operasyon öncesinde doğrulayın. Atanan tarlanın sahibinin **Tarla Günlüğü** butonundan işlem kaydı ekleyebilir, düzenleyebilir, listeleyebilir veya silebilirsiniz. Giriş yapan kullanıcılar fotoğrafları AI ile analiz edebilir ve günlük ziraat yorumu oluşturabilir; yorum yazdırılabilir raporda yer alır. PWA kabuğu kurulabilir; çevrimdışı durumda banner açılır ve hava/toprak verisi güncelmiş gibi gösterilmez, çevrimdışı tarla günlüğü kaydı oluşturulmaz. Drone simülasyonunu başlatabilir, otomasyon kurallarını yönetebilir ve sayfayı PDF olarak dışarı aktarabilirsiniz.

Yapı

- index.html
  - Tüm arayüz tasarımı
  - Stil dosyaları
  - Harita, arayüz ve analiz mantığı
- agronomy-data.js
  - Open-Meteo tahmin/arşiv ve ISRIC SoilGrids servisleri; fotoğraf hazırlama ve kimlik doğrulamalı Gemini Edge Function istekleri
- auth-service.js
  - Supabase kimlik doğrulama, AI istekleri için oturum token’ı, admin rolü kontrolü, arazi atamaları ve kamera listesi güncelleme
- supabase-rls.sql
  - Admin kontrollü atama RLS politikaları, profil tetikleyicisi ve mevcut kullanıcı aktarımı
- `supabase/functions/gemini-analyze/index.ts`
  - Supabase secret alanındaki `GEMINI_API_KEY` ile çalışan, oturum doğrulamalı Gemini 2.5 Flash Edge Function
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
  - Tarayıcı tabanlı kimlik doğrulama sağlar; `supabase-rls.sql` admin-only arazi atama/silme ve kullanıcıya özel görüntüleme kurallarını uygular.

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

