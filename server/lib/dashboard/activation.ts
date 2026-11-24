export interface ActivationInput {
  checkinCount: number;
  hasIntegration: boolean;
  memberCount: number;
}

export interface ActivationSteps {
  checkinDone: boolean;
  integrationDone: boolean;
  inviteDone: boolean;
  allDone: boolean;
}

export function computeActivationSteps(input: ActivationInput): ActivationSteps {
  const checkinDone = input.checkinCount > 0;
  const integrationDone = input.hasIntegration;
  const inviteDone = input.memberCount >= 2;
  return {
    checkinDone,
    integrationDone,
    inviteDone,
    allDone: checkinDone && integrationDone && inviteDone,
  };
}
