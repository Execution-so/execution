import { render, Html, Head, Body, Container, Text, Heading, Section, Img } from "@react-email/components";
import * as React from "react";
import { BRAND } from "@shared/brand";

interface WaitlistWelcomeProps {
  email: string;
}

function WaitlistWelcomeEmail({ email: _email }: WaitlistWelcomeProps) {
  const appUrl = process.env.APP_URL || BRAND.url;
  return (
    <Html>
      <Head />
      <Body style={{ background: "#FBFAF8", color: "#4A453F", fontFamily: "'Hanken Grotesk', system-ui, sans-serif" }}>
        <Container style={{ padding: "32px 24px", maxWidth: 560 }}>
          <Img
            src={`${appUrl}/logo-email.png`}
            width="124"
            height="56"
            alt={BRAND.name}
            style={{ display: "block", margin: "0 auto 32px" }}
          />
          <Heading
            style={{
              fontSize: 24,
              fontWeight: 600,
              color: "#1C1A17",
              fontFamily: "'Gloock', Georgia, serif",
              margin: "0 0 16px",
            }}
          >
            {`You're on the ${BRAND.name} waitlist.`}
          </Heading>
          <Section>
            <Text style={{ fontSize: 15, lineHeight: 1.6, color: "#4A453F" }}>
              {`${BRAND.name} connects the strategy you committed to with the work your team actually ships. Pace, our AI co-pilot, watches the graph between them and tells you when they start to disagree.`}
            </Text>
            <Text style={{ fontSize: 15, lineHeight: 1.6, color: "#4A453F" }}>
              We reply within two business days with next steps. Read-only to start; nothing is written to your tools without a prompt.
            </Text>
            <Text style={{ fontSize: 15, lineHeight: 1.6, color: "#6D665F" }}>
              - Sohaib<br />{`Founder, ${BRAND.name}`}
            </Text>
          </Section>
        </Container>
      </Body>
    </Html>
  );
}

export async function renderWaitlistWelcomeEmail(props: WaitlistWelcomeProps): Promise<string> {
  return render(<WaitlistWelcomeEmail {...props} />);
}

import { sendEmail } from "../email";

export async function sendWaitlistWelcome(args: { email: string }): Promise<void> {
  const html = await renderWaitlistWelcomeEmail({ email: args.email });
  await sendEmail(
    args.email,
    `You're on the ${BRAND.name} waitlist.`,
    html,
  );
}
