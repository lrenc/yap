import { afterEach, describe, expect, test } from 'bun:test';
import { useState } from 'react';
import { render } from 'ink-testing-library';
import Approval from '@/cli/components/approval/index.tsx';
import { ThemeProvider } from '@/cli/theme/index.ts';

describe('Approval', () => {
  let rendered: ReturnType<typeof render> | null = null;

  afterEach(() => {
    rendered?.unmount();
    rendered = null;
  });

  test('renders the approval prompt and command', async () => {
    rendered = render(
      <ThemeProvider>
        <Approval
          request={{
            id: 1,
            title: 'Would you like to run this command?',
            detail: 'npm test',
          }}
          cwd='/workspace'
          canApprove
        />
      </ThemeProvider>,
    );

    await waitFor(() => rendered?.lastFrame()?.includes(
      'Would you like to run this command?',
    ) === true);
    expect(rendered.lastFrame()).toContain(
      'Would you like to run this command?',
    );
    expect(rendered.lastFrame()).not.toContain('Enter approve');
    expect(rendered.lastFrame()).toContain('npm test · /workspace');
  });

  test('preserves newlines in multiline commands', async () => {
    const command = [
      "cat > /tmp/check.ts <<'EOF'",
      'import { sort } from "./sort";',
      'console.log(sort([]));',
      'EOF',
    ].join('\n');
    rendered = render(
      <ThemeProvider>
        <Approval
          request={{
            id: 1,
            title: 'Would you like to run this command?',
            detail: command,
          }}
          cwd='/workspace'
          canApprove
        />
      </ThemeProvider>,
    );
    await waitFor(() => rendered?.lastFrame()?.includes(
      'Would you like to run this command?',
    ) === true);

    const frame = rendered.lastFrame() ?? '';
    expect(frame).toContain("cat > /tmp/check.ts <<'EOF'");
    expect(frame).toContain('import { sort } from "./sort";');
    expect(frame).toContain('console.log(sort([]));');
    expect(frame).toContain('EOF');
    expect(frame).not.toContain('\uFFFD');
  });

  test('allows long commands to be scrolled from start to end', async () => {
    const command = Array.from(
      { length: 40 },
      (_value, index) => `line ${index + 1}`,
    ).join('\n');
    rendered = render(
      <ThemeProvider>
        <ControlledApproval command={command} />
      </ThemeProvider>,
    );

    await waitFor(() => rendered?.lastFrame()?.includes('line 1') === true);
    expect(rendered.lastFrame()).not.toContain('line 40');
    expect(rendered.lastFrame()).toContain('Scroll to end to approve');

    rendered.stdin.write('\x1b[1;5F');
    await waitFor(() => rendered?.lastFrame()?.includes('line 40') === true);
    expect(rendered.lastFrame()).not.toContain('Scroll to end to approve');
    expect(rendered.lastFrame()).toContain('PgUp/PgDn scroll command');
  });
});

function ControlledApproval({ command }: { command: string }) {
  const [canApprove, setCanApprove] = useState(false);
  return (
    <Approval
      request={{
        id: 1,
        title: 'Would you like to run this command?',
        detail: command,
      }}
      cwd='/workspace'
      maxRows={4}
      canApprove={canApprove}
      onReviewStateChange={setCanApprove}
    />
  );
}

async function waitFor(check: () => boolean): Promise<void> {
  const deadline = Date.now() + 1_000;
  while (!check()) {
    if (Date.now() >= deadline) {
      throw new Error('Timed out waiting for approval render');
    }
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}
