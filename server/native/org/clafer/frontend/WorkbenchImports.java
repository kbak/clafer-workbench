package org.clafer.frontend;

import java.io.DataInputStream;
import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/** Import capture over the pinned frontend API. No language/import parser is reimplemented. */
public final class WorkbenchImports {
    private static final long MaxBytes = 64L * 1024 * 1024;
    private WorkbenchImports() { }

    // [impl->req~source-imports~1]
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
        if (args.length != 7 || !args[0].equals("capture")) throw new IllegalArgumentException("Invalid import capture request");
        Path root = Path.of(args[2]).toAbsolutePath().normalize(), destination = Path.of(args[3]);
        Optional<String> base = args[6].equals("-") ? Optional.empty() : Optional.of(args[6]);
        Map<String, String> cached = args[5].equals("-") ? null : readCache(Path.of(args[5]));
        try {
            ModelFiles files = ModelFiles.read(args[1], List.of(), name -> {
                if (cached == null || !ModelFiles.isUrl(name)) return Optional.empty();
                if (!cached.containsKey(name)) throw new IllegalArgumentException("The captured imports do not contain " + name + "; refresh imports before running");
                return Optional.of(cached.get(name));
            }, new ModelFiles.ImportOptions(List.of(root.toString()), true, base, true));
            capture(files, root, destination, Path.of(args[4]), base);
        } catch (Exception e) { System.err.println(e.getMessage()); System.exit(1); }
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
