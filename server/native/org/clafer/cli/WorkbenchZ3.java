package org.clafer.cli;

import java.io.File;

/** Retains a loaded Z3 dispatch policy through the unchanged pinned native API. */
public final class WorkbenchZ3 {
    private WorkbenchZ3() { }

    // [impl->req~session-scope-transfer~1]
    public static void run(String[] args, boolean chocoRange) throws Exception {
        var options = Main.optionParser().parse(args);
        File file = (File) options.valueOf("file");
        CompilerOptions.validate(file, options);
        System.err.println("Workbench reload: retaining Z3 with "
                + (chocoRange ? "Choco integer-range semantics." : "native source-domain semantics."));
        if (chocoRange) Z3Cli.runFallback(file, options, System.out);
        else Z3Cli.run(file, options, System.out);
    }
}
