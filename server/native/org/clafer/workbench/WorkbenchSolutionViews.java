package org.clafer.workbench;

import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.UnaryOperator;
import org.clafer.ig.ClaferModel;
import org.clafer.ig.ClaferModel.*;
import org.clafer.ig.Solution;
import org.clafer.ig.SolutionView;

/** Adapts validated typed records to the pinned native view library; no solver is invoked. */
public final class WorkbenchSolutionViews {
    private static final int MaxBytes = 16 * 1024 * 1024;
    private WorkbenchSolutionViews() { }
    private static int count(DataInputStream in) throws IOException {
        int value = in.readInt();
        if (value < 0 || value > 16 * 1024 * 1024) throw new IOException("Invalid view input length");
        return value;
    }
    private static String text(DataInputStream in) throws IOException {
        int length = count(in);
        byte[] bytes = in.readNBytes(length);
        if (bytes.length != length) throw new IOException("Truncated view input");
        return new String(bytes, StandardCharsets.UTF_8);
    }
    private static void text(DataOutputStream out, String text) throws IOException {
        // Enforce the aggregate file budget before each write. The Node-side
        // post-exit stat is too late to protect temporary storage.
        if (text.length() > MaxBytes) throw new IOException("Native solution views exceed 16 MiB");
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        if ((long) out.size() + Integer.BYTES + bytes.length > MaxBytes)
            throw new IOException("Native solution views exceed 16 MiB");
        out.writeInt(bytes.length); out.write(bytes);
    }
    private static Clafer node(DataInputStream in, int depth) throws IOException {
        if (depth > 512) throw new IOException("View nesting exceeds its limit");
        Id id = new Id(text(in), 0);
        String uid = text(in);
        Value value = switch (in.readUnsignedByte()) {
            case 0 -> null;
            case 1 -> new BigIntValue(new BigInteger(text(in)));
            case 2 -> new DecimalValue(new BigDecimal(text(in)));
            case 3 -> {
                String[] fraction = text(in).split("/", -1);
                yield new RationalValue(new BigInteger(fraction[0]), fraction.length == 1 ? BigInteger.ONE : new BigInteger(fraction[1]));
            }
            case 4 -> new DoubleValue(Double.parseDouble(text(in)));
            case 5 -> new StringValue(text(in));
            case 6 -> new AliasValue(new Id(text(in), 0));
            case 7 -> new AlgebraicValue(text(in));
            case 8 -> new BitVecValue(in.readInt(), new BigInteger(text(in)));
            default -> throw new IOException("Unknown value in view input");
        };
        int count = count(in);
        List<Clafer> children = new ArrayList<>();
        for (int i = 0; i < count; i++) children.add(node(in, depth + 1));
        return new Clafer(id, uid, value, children);
    }
    private static Solution solution(DataInputStream in) throws IOException {
        boolean temporal = in.readBoolean(); int loop = in.readInt(), count = count(in);
        List<ClaferModel> states = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            int roots = count(in); List<Clafer> nodes = new ArrayList<>();
            for (int j = 0; j < roots; j++) nodes.add(node(in, 0));
            states.add(new ClaferModel(nodes));
        }
        if (temporal) {
            if (loop < 0 || loop >= states.size()) throw new IOException("Invalid loop in view input");
            return new Solution.Trace(states, loop);
        }
        if (states.size() != 1) throw new IOException("Invalid instance in view input");
        return new Solution.Instance(states.getFirst());
    }
    // [impl->req~solution-render~1]
    public static void main(String[] args) throws Exception {
        if (args.length != 2) throw new IllegalArgumentException("Invalid solution view request");
        try (var in = new DataInputStream(Files.newInputStream(Path.of(args[0])))) {
            if (in.readInt() != 1) throw new IOException("Unsupported view input version");
            boolean z3 = in.readBoolean(); int ordinal = count(in), declarations = count(in);
            Map<String, String> names = new HashMap<>();
            for (int i = 0; i < declarations; i++) names.put(text(in), text(in));
            Solution previous = in.readBoolean() ? solution(in) : null;
            Solution current = solution(in);
            if (in.read() != -1) throw new IOException("Trailing view input");
            UnaryOperator<String> naming = z3 ? uid -> names.getOrDefault(uid, uid) : uid -> uid;
            try (var out = new DataOutputStream(Files.newOutputStream(Path.of(args[1])))) {
                out.writeInt(1);
                text(out, SolutionView.showSolution(ordinal, current));
                text(out, SolutionView.solutionDot(current));
                text(out, SolutionView.showSolutionDiff(naming, ordinal, previous, current));
                text(out, SolutionView.solutionDiffDot(naming, previous, current));
            }
        }
    }
}
