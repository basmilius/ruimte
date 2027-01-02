export const REPORT = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="check" tests="5">
  <testsuite name="src/cart.test.ts" file="src/cart.test.ts">
    <testsuite name="cart" file="src/cart.test.ts" line="2">
      <testcase name="adds a line" time="0.001" line="3" />
      <testsuite name="totals" file="src/cart.test.ts" line="4">
        <testcase name="rounds &quot;up&quot; &lt;half&gt;" classname="totals &gt; cart" time="0.012" file="src/cart.test.ts" line="5">
          <failure type="AssertionError" message="Expected: 2&#10;Received: 1">Expected: 2&#10;Received: 1&#10;&#10;      at src/cart.test.ts:7:66&#10;</failure>
        </testcase>
        <testcase name="later" file="src/cart.test.ts" line="9"><skipped /></testcase>
      </testsuite>
    </testsuite>
  </testsuite>
  <testsuite name="src/mail.test.ts" file="src/mail.test.ts">
    <testcase name="sends" file="src/mail.test.ts" line="4" />
    <testcase name="sends" file="src/mail.test.ts" line="4"><failure message="No route" /></testcase>
  </testsuite>
</testsuites>
`;
