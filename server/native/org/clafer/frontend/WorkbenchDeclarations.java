package org.clafer.frontend;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

/** Exports identities from the pinned frontend, without parsing display names. */
public final class WorkbenchDeclarations {
    private WorkbenchDeclarations() { }

    // [impl->req~session-declarations~1]
    public static void main(String[] args) throws Exception {
        if (args.length != 3) throw new IllegalArgumentException("Invalid declaration request");
        try {
            ModelFiles files = ModelFiles.read(args[0], List.of(), p -> Optional.empty(),
                    new ModelFiles.ImportOptions(List.of(args[1]), true, Optional.empty(), true));
            ToIr.Result model = ToIr.toIr(files);
            if (!model.messages().isEmpty()) throw new IllegalArgumentException(String.join("\n", model.messages()));
            StringBuilder json = new StringBuilder("[");
            boolean first = true;
            for (var c : model.names().clafers()) {
                if (!first) json.append(','); first = false;
                List<String> path = new ArrayList<>();
                for (var at = c; at != null; at = at.parent().orElse(null)) path.addFirst(at.name());
                json.append("{\"uid\":").append(WikiRenderer.quote(c.uid()))
                        .append(",\"path\":[").append(String.join(",", path.stream().map(WikiRenderer::quote).toList()))
                        .append("],\"abstract\":").append(c.isAbstract()).append('}');
            }
            Files.writeString(Path.of(args[2]), json.append(']').toString());
        } catch (Exception e) { System.err.println(e.getMessage()); System.exit(1); }
    }
}
