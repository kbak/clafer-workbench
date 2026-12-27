package org.clafer.frontend;

import java.nio.file.Path;
import java.util.List;
import java.util.Optional;

/** Only the test fixture permits loopback HTTP. Product capture always requires public imports. */
public final class CaptureFixture {
    public static void main(String[] args) throws Exception {
        Path root = Path.of(args[1]);
        Optional<String> base = Optional.of(args[4]);
        ModelFiles files = ModelFiles.read(args[0], List.of(), name -> Optional.empty(),
            new ModelFiles.ImportOptions(List.of(root.toString()), false, base, true));
        WorkbenchImports.capture(files, root, Path.of(args[2]), Path.of(args[3]), base);
    }
}
