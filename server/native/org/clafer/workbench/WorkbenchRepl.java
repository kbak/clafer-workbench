package org.clafer.workbench;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.PrintStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Base64;
import org.clafer.cli.Main;

/** Frames the unchanged native CLI's output and actual input-read boundaries. */
public final class WorkbenchRepl {
    private static final PrintStream Wire = System.out;
    private WorkbenchRepl() { }

    private static synchronized void frame(String json) {
        Wire.println(json); Wire.flush();
    }

    private static final class FramedOutput extends OutputStream {
        private final String stream;
        FramedOutput(String stream) { this.stream = stream; }
        @Override public void write(int value) { write(new byte[] { (byte) value }, 0, 1); }
        @Override public void write(byte[] bytes, int offset, int length) {
            if (length == 0) return;
            frame("{\"type\":\"output\",\"stream\":\"" + stream + "\",\"data\":\""
                + Base64.getEncoder().encodeToString(Arrays.copyOfRange(bytes, offset, offset + length)) + "\"}");
        }
    }

    /** Never prefetch a second command: ready is emitted only when the REPL asks for input. */
    private static final class CommandInput extends InputStream {
        private final BufferedReader input;
        private byte[] pending = new byte[0];
        private int offset;
        private long boundary;
        CommandInput(InputStream input) { this.input = new BufferedReader(new InputStreamReader(input, StandardCharsets.UTF_8)); }
        @Override public int available() { return pending.length - offset; }
        @Override public int read() throws IOException {
            byte[] one = new byte[1]; return read(one, 0, 1) < 0 ? -1 : Byte.toUnsignedInt(one[0]);
        }
        @Override public int read(byte[] bytes, int start, int length) throws IOException {
            if (length == 0) return 0;
            if (offset == pending.length) {
                System.out.flush(); System.err.flush();
                frame("{\"type\":\"ready\",\"boundary\":" + boundary++ + "}");
                String line = input.readLine();
                if (line == null) return -1;
                pending = (line + "\n").getBytes(StandardCharsets.UTF_8); offset = 0;
            }
            int copied = Math.min(length, pending.length - offset);
            System.arraycopy(pending, offset, bytes, start, copied); offset += copied;
            return copied;
        }
    }

    // [impl->req~session-process~1]
    public static void main(String[] args) throws Exception {
        System.setIn(new CommandInput(System.in));
        System.setOut(new PrintStream(new FramedOutput("stdout"), true, StandardCharsets.UTF_8));
        System.setErr(new PrintStream(new FramedOutput("stderr"), true, StandardCharsets.UTF_8));
        if (args.length > 0 && (args[0].equals("--workbench-z3-source") || args[0].equals("--workbench-z3-choco-range")))
            org.clafer.cli.WorkbenchZ3.run(Arrays.copyOfRange(args, 1, args.length), args[0].equals("--workbench-z3-choco-range"));
        else Main.main(args);
        System.out.flush(); System.err.flush();
        frame("{\"type\":\"returned\"}");
    }
}
