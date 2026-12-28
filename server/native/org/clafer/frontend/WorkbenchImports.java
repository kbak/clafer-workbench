package org.clafer.frontend;

import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.ConnectException;
import java.net.NoRouteToHostException;
import java.net.Proxy;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.SSLException;
import okhttp3.ConnectionPool;
import okhttp3.Dns;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Protocol;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;

/** Import capture over the pinned frontend API. No language/import parser is reimplemented. */
public final class WorkbenchImports {
    private static final long MaxBytes = 64L * 1024 * 1024;
    private record AllowedPrefix(String scheme, String host, int port, String encodedPath) { }
    private static final class AllowedHttp {
        private static final int MaxRedirects = 10;
        private static final Duration Timeout = Duration.ofSeconds(30);
        static final OkHttpClient Client = new OkHttpClient.Builder()
                .proxy(Proxy.NO_PROXY)
                .dns(Dns.SYSTEM)
                .protocols(List.of(Protocol.HTTP_1_1))
                .followRedirects(false)
                .followSslRedirects(false)
                .retryOnConnectionFailure(false)
                .connectionPool(new ConnectionPool(0, 1, TimeUnit.SECONDS))
                .connectTimeout(Timeout)
                .readTimeout(Timeout)
                .writeTimeout(Timeout)
                .build();
    }
    private WorkbenchImports() { }

    // [impl->req~source-imports~1]
    // [impl->req~deployment-rollout~1]
    public static void main(String[] args) throws Exception {
        if (args.length == 3 && args[0].equals("fetch")) {
            try {
                URI url = new URI(args[1]);
                if (!List.of("http", "https").contains(url.getScheme()) || url.getUserInfo() != null)
                    throw new IllegalArgumentException("A public HTTP(S) model URL without credentials is required");
                String text = Http.get(url, false, true);
                Files.writeString(Path.of(args[2]), "{\"text\":" + WikiRenderer.quote(text) + "}", StandardCharsets.UTF_8);
            } catch (Exception e) { System.err.println(e.getMessage()); System.exit(1); }
            return;
        }
        if ((args.length != 7 && args.length != 8) || !args[0].equals("capture")) throw new IllegalArgumentException("Invalid import capture request");
        Path root = Path.of(args[2]).toAbsolutePath().normalize(), destination = Path.of(args[3]);
        Optional<String> base = args[6].equals("-") ? Optional.empty() : Optional.of(args[6]);
        Map<String, String> cached = args[5].equals("-") ? null : readCache(Path.of(args[5]));
        try {
            List<AllowedPrefix> allowedPrefixes = args.length == 8 && !args[7].equals("-")
                    ? readAllowedPrefixes(Path.of(args[7]))
                    : List.of();
            ModelFiles files = ModelFiles.read(args[1], List.of(), name -> {
                if (!ModelFiles.isUrl(name)) return Optional.empty();
                if (cached != null) {
                    if (!cached.containsKey(name)) throw new IllegalArgumentException("The captured imports do not contain " + name + "; refresh imports before running");
                    return Optional.of(cached.get(name));
                }
                if (!allowedPrefixes.isEmpty()) {
                    return Optional.of(fetchAllowedImport(name, allowedPrefixes));
                }
                return Optional.empty();
            }, new ModelFiles.ImportOptions(List.of(root.toString()), true, base, true));
            capture(files, root, destination, Path.of(args[4]), base);
        } catch (Exception e) { System.err.println(e.getMessage()); System.exit(1); }
    }

    private static List<AllowedPrefix> readAllowedPrefixes(Path file) throws IOException {
        List<AllowedPrefix> prefixes = new ArrayList<>();
        for (String raw : Files.readAllLines(file, StandardCharsets.UTF_8)) {
            String trimmed = raw.trim();
            if (trimmed.isEmpty()) continue;
            prefixes.add(parseAllowedPrefix(trimmed));
        }
        return List.copyOf(prefixes);
    }

    private static AllowedPrefix parseAllowedPrefix(String raw) throws IOException {
        if (hasControlOrBackslash(raw) || raw.chars().anyMatch(Character::isWhitespace)) {
            throw new IOException("Invalid URL prefix in WORKBENCH_ALLOWED_MODEL_URLS: " + raw);
        }
        try {
            URI rawUri = new URI(raw);
            if (rawUri.getRawPath() != null && hasUnsafeEncodedPath(rawUri.getRawPath())) {
                throw new IOException("Invalid URL prefix in WORKBENCH_ALLOWED_MODEL_URLS: " + raw);
            }
        } catch (URISyntaxException e) {
            throw new IOException("Invalid URL prefix in WORKBENCH_ALLOWED_MODEL_URLS: " + raw);
        }
        HttpUrl parsed = HttpUrl.parse(raw);
        if (parsed == null || !List.of("http", "https").contains(parsed.scheme())
                || !parsed.encodedUsername().isEmpty() || !parsed.encodedPassword().isEmpty()
                || parsed.encodedQuery() != null || parsed.encodedFragment() != null
                || hasUnsafeEncodedPath(parsed.encodedPath())) {
            throw new IOException("Invalid URL prefix in WORKBENCH_ALLOWED_MODEL_URLS: " + raw);
        }
        String p = parsed.encodedPath();
        while (p.endsWith("/")) p = p.substring(0, p.length() - 1);
        return new AllowedPrefix(parsed.scheme(), parsed.host(), parsed.port(), p);
    }

    private static boolean hasControlOrBackslash(String raw) {
        for (int i = 0; i < raw.length(); i++) {
            char c = raw.charAt(i);
            if (c == '\\' || c <= 0x1F || c == 0x7F) return true;
        }
        return false;
    }

    private static String decodePercent(String raw) {
        ByteArrayOutputStream out = new ByteArrayOutputStream(raw.length());
        for (int i = 0; i < raw.length(); ) {
            char ch = raw.charAt(i);
            if (ch == '%') {
                if (i + 2 >= raw.length()) return null;
                int hi = Character.digit(raw.charAt(i + 1), 16);
                int lo = Character.digit(raw.charAt(i + 2), 16);
                if (hi < 0 || lo < 0) return null;
                out.write((hi << 4) | lo);
                i += 3;
            } else {
                int cp = raw.codePointAt(i);
                byte[] utf8 = new String(Character.toChars(cp)).getBytes(StandardCharsets.UTF_8);
                out.write(utf8, 0, utf8.length);
                i += Character.charCount(cp);
            }
        }
        return out.toString(StandardCharsets.UTF_8);
    }

    private static boolean hasUnsafeEncodedPath(String encodedPath) {
        String lower = encodedPath.toLowerCase(Locale.ROOT);
        if (lower.contains("%2f") || lower.contains("%5c") || lower.contains("%00")) return true;
        String decoded = decodePercent(encodedPath);
        if (decoded == null || decoded.contains("\\") || decoded.indexOf('\0') >= 0) return true;
        for (String segment : decoded.split("/", -1)) {
            if (segment.equals("..")) return true;
        }
        return false;
    }

    private static boolean isAllowedHttpUrl(HttpUrl url, List<AllowedPrefix> prefixes) {
        if (url == null || !List.of("http", "https").contains(url.scheme())
                || !url.encodedUsername().isEmpty() || !url.encodedPassword().isEmpty()
                || url.encodedFragment() != null || hasUnsafeEncodedPath(url.encodedPath())) {
            return false;
        }
        String path = url.encodedPath();
        return prefixes.stream().anyMatch(prefix ->
                url.scheme().equals(prefix.scheme())
                        && url.host().equals(prefix.host())
                        && url.port() == prefix.port()
                        && (prefix.encodedPath().isEmpty()
                                || path.equals(prefix.encodedPath())
                                || path.startsWith(prefix.encodedPath() + "/")));
    }

    private static HttpUrl parseInitialAllowedUrl(String urlText, List<AllowedPrefix> prefixes) {
        if (hasControlOrBackslash(urlText)) return null;
        try {
            URI rawUri = new URI(urlText);
            if (rawUri.getRawPath() != null && hasUnsafeEncodedPath(rawUri.getRawPath())) return null;
        } catch (URISyntaxException e) {
            return null;
        }
        HttpUrl parsed = HttpUrl.parse(urlText);
        return isAllowedHttpUrl(parsed, prefixes) ? parsed : null;
    }

    // [impl->req~deployment-rollout~1]
    // [impl->req~source-imports~1]
    private static String fetchAllowedImport(String urlText, List<AllowedPrefix> prefixes) {
        HttpUrl current = parseInitialAllowedUrl(urlText, prefixes);
        if (current == null) {
            throw new IllegalArgumentException("cannot read " + urlText + ": this import URL is not permitted by WORKBENCH_ALLOWED_MODEL_URLS");
        }
        for (int redirects = 0; ; redirects++) {
            Request request = new Request.Builder()
                    .url(current)
                    .header("User-Agent", "clafer-frontend")
                    .header("Accept", "*/*")
                    .build();
            try (Response r = AllowedHttp.Client.newCall(request).execute()) {
                Optional<String> location = Optional.ofNullable(r.header("Location"));
                if (List.of(301, 302, 303, 307, 308).contains(r.code()) && location.isPresent()) {
                    if (redirects == AllowedHttp.MaxRedirects) {
                        throw new IllegalArgumentException("cannot read " + urlText + ": TooManyRedirects");
                    }
                    String rawLocation = location.get().trim();
                    int endOfPath = rawLocation.length();
                    int q = rawLocation.indexOf('?'), h = rawLocation.indexOf('#');
                    if (q >= 0 && q < endOfPath) endOfPath = q;
                    if (h >= 0 && h < endOfPath) endOfPath = h;
                    String lowerLocationPath = rawLocation.substring(0, endOfPath).toLowerCase(Locale.ROOT);
                    if (rawLocation.isEmpty() || hasControlOrBackslash(rawLocation)
                            || lowerLocationPath.contains("%2f") || lowerLocationPath.contains("%5c") || lowerLocationPath.contains("%00")) {
                        throw new IllegalArgumentException("cannot read " + urlText + ": redirect target is not permitted by WORKBENCH_ALLOWED_MODEL_URLS");
                    }
                    HttpUrl next = current.resolve(Http.escape(rawLocation));
                    if (!isAllowedHttpUrl(next, prefixes)) {
                        throw new IllegalArgumentException("cannot read " + urlText + ": redirect target is not permitted by WORKBENCH_ALLOWED_MODEL_URLS");
                    }
                    current = next;
                    continue;
                }
                if (r.code() < 200 || r.code() >= 300) {
                    throw new IllegalArgumentException("cannot read " + urlText + ": HTTP " + r.code() + " " + r.message());
                }
                String decodedPath = decodePercent(current.encodedPath());
                if (decodedPath == null || !ModelFiles.isModelPath(decodedPath)) {
                    throw new IllegalArgumentException("cannot read " + urlText + ": redirected to " + current + ", which is not a .cfr file");
                }
                Optional<String> contentType = Optional.ofNullable(r.header("Content-Type"));
                if (!Http.isModelContentType(contentType)) {
                    throw new IllegalArgumentException("cannot read " + urlText + ": it is served as " + contentType.orElse("") + ", not as a Clafer model");
                }
                ResponseBody responseBody = r.body();
                if (responseBody == null) {
                    throw new IllegalArgumentException("cannot read " + urlText + ": empty response body");
                }
                byte[] body;
                try (InputStream in = responseBody.byteStream()) {
                    body = in.readNBytes(Http.MaxDownload + 1);
                }
                if (body.length > Http.MaxDownload) {
                    throw new IllegalArgumentException("cannot read " + urlText + ": larger than " + Http.MaxDownload / (1024 * 1024) + " MB");
                }
                return new String(body, StandardCharsets.UTF_8);
            } catch (IllegalArgumentException e) {
                throw e;
            } catch (SocketTimeoutException e) {
                String m = String.valueOf(e.getMessage()).toLowerCase(Locale.ROOT);
                throw new IllegalArgumentException("cannot read " + urlText + ": " + (m.contains("connect") ? "ConnectionTimeout" : "ResponseTimeout"));
            } catch (ConnectException | UnknownHostException | NoRouteToHostException e) {
                throw new IllegalArgumentException("cannot read " + urlText + ": does not exist");
            } catch (SSLException e) {
                throw new IllegalArgumentException("cannot read " + urlText + ": TLS: " + e.getMessage());
            } catch (IOException e) {
                throw new IllegalArgumentException("cannot read " + urlText + ": " + e.getMessage());
            }
        }
    }

    private static Map<String, String> readCache(Path file) throws IOException {
        try (DataInputStream in = new DataInputStream(Files.newInputStream(file))) {
            int count = in.readInt();
            if (count < 0 || count > 10000) throw new IOException("Invalid captured import count");
            Map<String, String> result = new HashMap<>(); long total = 0;
            for (int i = 0; i < count; i++) {
                int keySize = in.readInt();
                if (keySize < 0 || keySize > 65536) throw new IOException("Invalid captured import URL");
                String key = new String(in.readNBytes(keySize), StandardCharsets.UTF_8);
                int size = in.readInt(); total += size;
                if (size < 0 || total > MaxBytes || !ModelFiles.isUrl(key) || result.containsKey(key)) throw new IOException("Invalid captured import data");
                byte[] text = in.readNBytes(size);
                if (text.length != size) throw new IOException("Incomplete captured import data");
                result.put(key, new String(text, StandardCharsets.UTF_8));
            }
            if (in.read() != -1) throw new IOException("Unexpected captured import data");
            return result;
        }
    }

    /** Also exercised with a real local HTTP fixture by the integration harness. */
    // [impl->req~source-imports~1]
    static void capture(ModelFiles files, Path root, Path destination, Path manifest, Optional<String> base) throws IOException {
        if (!files.errors().isEmpty()) throw new IOException(String.join("\n", files.errors()));
        if (files.files().isEmpty()) throw new IOException("The importer returned no source files");
        long bytes = 0;
        for (ModelFiles.ModelFile file : files.files()) {
            bytes += file.text().getBytes(StandardCharsets.UTF_8).length;
            if (bytes > MaxBytes) throw new IOException("The complete import closure exceeds the 64 MiB limit");
        }
        Map<String, String> staged = new LinkedHashMap<>(), original = new LinkedHashMap<>();
        String remotePrefix = "__clafer_imports";
        while (hasLocalPrefix(files, root, remotePrefix)) remotePrefix += "_";
        int remote = 0;
        for (ModelFiles.ModelFile file : files.files()) {
            String id = originalId(file.path(), root), key = key(ModelFiles.location(file.path()));
            String relative = ModelFiles.isUrl(file.path())
                    ? remotePrefix + "/" + remote++ + "/" + Path.of(ModelFiles.localName(file.path())).getFileName()
                    : id;
            validateRelative(relative);
            staged.put(key, relative); original.put(key, id);
        }
        Files.createDirectories(destination);
        StringBuilder json = new StringBuilder("{\"files\":[");
        boolean first = true;
        ModelFiles.ModelFile entry = files.files().getLast();
        for (ModelFiles.ModelFile file : files.files()) {
            String key = key(ModelFiles.location(file.path())), relative = staged.get(key);
            String rewritten = stageImports(file, file == entry ? base : Optional.empty(), staged);
            Path target = destination.resolve(relative);
            Files.createDirectories(target.getParent());
            Files.writeString(target, rewritten, StandardCharsets.UTF_8);
            if (!first) json.append(','); first = false;
            json.append("{\"id\":").append(WikiRenderer.quote(original.get(key)))
                    .append(",\"path\":").append(WikiRenderer.quote(relative))
                    .append(",\"text\":").append(WikiRenderer.quote(file.text())).append('}');
        }
        json.append("],\"entry\":").append(WikiRenderer.quote(staged.get(key(ModelFiles.location(entry.path()))))).append('}');
        Files.writeString(manifest, json, StandardCharsets.UTF_8);
    }

    private static boolean hasLocalPrefix(ModelFiles files, Path root, String prefix) {
        return files.files().stream().filter(f -> !ModelFiles.isUrl(f.path()))
                .map(f -> originalId(f.path(), root)).anyMatch(id -> id.startsWith(prefix + "/"));
    }
    private static String originalId(String value, Path root) {
        return ModelFiles.isUrl(value) ? value : root.relativize(Path.of(value).toAbsolutePath().normalize()).toString();
    }
    private static String key(ModelFiles.Location location) throws IOException {
        if (location.url().isPresent()) return location.show();
        Path file = Path.of(location.path());
        return Files.exists(file) ? file.toRealPath().toString() : location.path();
    }
    private static void validateRelative(String name) throws IOException {
        Path file = Path.of(name);
        if (file.isAbsolute() || name.contains("\\") || name.contains(":") || !name.toLowerCase(java.util.Locale.ROOT).endsWith(".cfr") ||
                file.normalize().startsWith("..")) throw new IOException("Invalid captured source path: " + name);
    }
    private static String quoteArgument(String arg) { return "\"" + arg.replace("\"", "\\\"") + "\""; }

    /** Rewrite only import locations, using the native tokenizer and option-name resolver. */
    private static String stageImports(ModelFiles.ModelFile file, Optional<String> base, Map<String, String> staged) throws IOException {
        String text = file.text(), prefix = "//# OPTIONS ";
        if (!text.startsWith(prefix)) return text;
        int newline = text.indexOf('\n');
        List<String> args = new ArrayList<>(ModelOptions.splitArgs(text.substring(prefix.length(), newline < 0 ? text.length() : newline).replace("\r", "")));
        String current = staged.get(key(ModelFiles.location(file.path())));
        Path parent = Path.of(current).getParent();
        ModelFiles.Location location = ModelFiles.location(base.orElse(file.path()));
        boolean changed = false;
        for (int i = 0; i < args.size(); i++) {
            String arg = args.get(i), name = arg.split("=", 2)[0];
            if (!ClaferCommand.resolveLongOption(name).orElse(name).equals("--import")) continue;
            String value;
            if (arg.contains("=")) value = arg.substring(arg.indexOf('=') + 1);
            else if (i + 1 < args.size()) value = args.get(++i);
            else continue; // Preserve malformed options for native compilation diagnostics.
            if (value.isEmpty()) continue;
            String target = staged.get(key(ModelFiles.importLocation(file.path(), location, value)));
            if (target == null) throw new IOException("Import closure is missing " + value);
            String relative = (parent == null ? Path.of(target) : parent.relativize(Path.of(target))).toString();
            if (arg.contains("=")) args.set(i, "--import=" + relative);
            else args.set(i, relative);
            changed = true;
        }
        if (!changed) return text;
        return prefix + String.join(" ", args.stream().map(WorkbenchImports::quoteArgument).toList())
                + (newline < 0 ? "" : text.substring(newline));
    }
}
