# Potion

Potion bir not, görev ve veritabanı uygulamasıdır. Sayfalar bloklardan oluşur, veritabanları tablo, pano, takvim ve zaman çizelgesi gibi görünümlerle düzenlenir. Arka uç tamamen Python ile yazıldı. Masaüstü uygulaması Windows ve macOS'ta çalışır.

Manisa Celal Bayar Üniversitesi Python Programlama dersi projesidir.

Sürüm: 1.0.0

## Özellikler

- Blok editörü: metin, başlıklar, listeler, yapılacaklar, kod, denklem, alıntı, bilgi kutusu, resim, video, dosya, yer imi, çizim, sekmeler, buton ve senkron blok.
- Veritabanı görünümleri: tablo, pano, liste, galeri, takvim, zaman çizelgesi, akış, form, harita, grafik ve gösterge paneli.
- Filtre, sıralama, gruplama, alt gruplama ve göreli tarih filtreleri.
- Formül, ilişki, toplama, kişi, tarih, doğrulama, konum ve buton özellikleri.
- Alt öğeler, zaman çizelgesinde bağımlılıklar, satır şablonları ve otomasyonlar.
- Yerel ağda birlikte düzenleme, yorumlar, @bahsetme, hatırlatıcılar ve gelen kutusu.
- Tam metin arama, arama filtreleri, sayfada bul ve değiştir.
- Geri alma, yineleme ve sayfa geçmişinden eski bir sürüme dönme.
- Markdown, CSV ve HTML içe aktarma. Markdown, HTML, CSV ve PDF dışa aktarma.
- Sekmeler, grafik görünümü, odak modu, sayfa analizi, denetim kaydı, açık ve koyu tema.

## İndirme

Hazır sürümler GitHub'daki Releases sayfasındadır.

| Sistem | Dosya |
|---|---|
| Windows 10 ve 11, 64 bit | `Potion-1.0.0-windows-x64.exe` |
| macOS 11 ve üstü, Apple Silicon | `Potion-1.0.0-macos-arm64.zip` |

Windows'ta exe dosyasını çalıştırmak yeterlidir. Uygulama imzalı olmadığı için SmartScreen uyarı verebilir. Bu durumda Ek bilgi, ardından Yine de çalıştır seçilir. Pencere WebView2 kullanır. Windows 11'de hazır gelir, Windows 10'da çoğu bilgisayarda kuruludur.

macOS'ta zip dosyası açılır ve Potion.app Uygulamalar klasörüne taşınır. Uygulama imzalı olmadığı için macOS ilk açılışı engeller. Sistem Ayarları içinde Gizlilik ve Güvenlik bölümündeki Yine de Aç düğmesiyle açılır. Intel işlemcili Mac'lerde uygulama kaynaktan derlenmelidir.

## Geliştirme

Python 3.13 gerekir.

```
git clone <repo-adresi>
cd python_proje_potion
python -m pip install -r requirements.txt
```

| Komut | İş |
|---|---|
| `calistir.bat` | Windows'ta masaüstü penceresini açar |
| `bash calistir.sh` | macOS ve Linux'ta masaüstü penceresini açar |
| `calistir.bat --tarayici` | Yalnız sunucuyu açar, uygulama tarayıcıdan kullanılır |

Geliştirirken gerçek notlara dokunmamak için `POTION_VERI` ortam değişkeniyle ayrı bir veri klasörü verilir:

```
set POTION_VERI=%TEMP%\potion-test
export POTION_VERI=/tmp/potion-test
```

İlk satır Windows, ikinci satır macOS ve Linux içindir.

`python paketleme/duman_testi.py` uygulamayı boş bir geçici veriyle açar ve temel uçların cevap verdiğini denetler. Derlenmiş dosyayı denemek için yolu argüman olarak verilir: `python paketleme/duman_testi.py dist/Potion.exe`

## Derleme

```
python -m pip install -r requirements-derleme.txt
```

| Sistem | Komut | Çıktı |
|---|---|---|
| Windows | `derle.bat` | `dist\Potion.exe` |
| macOS | `bash derle.sh` | `dist/Potion.app` |

PyInstaller yalnızca üzerinde çalıştığı işletim sistemi için derler. Windows dosyası Windows'ta, macOS dosyası macOS'ta üretilir.

### GitHub üzerinden sürüm çıkarma

`v` ile başlayan bir etiket gönderildiğinde `.github/workflows/derle.yml` iş akışı Windows ve macOS'ta derler, iki sistemde de duman testini çalıştırır ve dosyaları Releases sayfasına yükler.

```
git tag v1.0.0
git push origin v1.0.0
```

Etiket, `app/__init__.py` içindeki `__version__` ile aynı sürümü göstermelidir. İş akışı Actions sekmesinden elle de başlatılabilir. O zaman dosyalar Releases'e değil, iş akışının çıktılarına eklenir.

## Proje yapısı

```
app/              uygulama
  main.py         masaüstü kabuğu, sunucuyu ve pencereyi açar
  api.py          Flask REST uçları
  db.py           SQLite şeması, bağlantı ve arama dizini
  ops.py          operation ve transaction motoru, geri alma
  sorgu.py        filtre, sıralama ve gruplama
  formul.py       formül dili
  canli.py        gerçek zamanlı ortak çalışma
  bildirim.py     bildirimler ve hatırlatıcılar
  otomasyon.py    veritabanı otomasyonları
  sablon.py       satır şablonları
  surum.py        sayfa geçmişi
  onizleme.py     yer imi önizlemesi
  masaustu.py     işletim sistemi entegrasyonu
  tohum.py        ilk açılıştaki örnek içerik
  web/            arayüz: HTML, CSS ve JavaScript
paketleme/        PyInstaller tanımı, macOS simgesi ve duman testi
.github/          GitHub Actions derleme iş akışı
baslat.py         derlenmiş uygulamanın giriş noktası
```

## Veri

| Sistem | Konum |
|---|---|
| Windows | `%APPDATA%\Potion\potion.db` |
| macOS | `~/Library/Application Support/Potion/potion.db` |
| Linux | `~/.local/share/Potion/potion.db` |

Veritabanı SQLite'tır. WAL kipi ve FTS5 tam metin arama kullanılır. Uygulamanın önceki adıyla Windows'ta `%APPDATA%\PythonNotion` altında tutulan veri ilk açılışta yeni klasöre kopyalanır. Eski klasör yedek olarak yerinde kalır.

## Mimari

Arayüz bir pywebview penceresinde çalışır. Pencere Windows'ta WebView2, macOS'ta WebKit kullanır ve yalnızca 127.0.0.1 üzerinde dinleyen yerel bir Flask sunucusuyla konuşur. Sunucuyu waitress çalıştırır.

İstemci satırları doğrudan güncellemez. Her değişiklik `POST /api/transaction` ucuna bir operations dizisi olarak gönderilir:

```json
{"operations": [
  {"pointer": {"table": "block", "id": "...", "spaceId": "..."},
   "command": "set", "path": ["properties", "title"], "args": [["merhaba"]]}
]}
```

Komutlar `set`, `update`, `listAfter`, `listBefore` ve `listRemove`'dur. Dizinin tamamı tek bir SQLite transaction'ında uygulanır, bir hata olursa hiçbiri yazılmaz. Her transaction tersiyle birlikte `transaction_log` tablosuna kaydedilir. Geri alma ve sayfa geçmişi bu kayıttan çalışır. `path` alanının ilk elemanı `app/ops.py` içindeki `IZINLI_KOLONLAR` beyaz listesinden geçer, böylece istemci izin verilmeyen bir kolona yazamaz.
