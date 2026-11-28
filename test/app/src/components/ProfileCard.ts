import { UIElement, html } from "@earkeep/framework";

export const profileCardRenders = { count: 0 };

export interface ProfileCardProps {
  name: string;
  age?: number;
  verified?: boolean;
  displayName?: string;
  tags?: string[];
}

export class ProfileCard extends UIElement<ProfileCardProps> {
  render({ name, age, verified, displayName, tags }: ProfileCardProps) {
    profileCardRenders.count++;
    return html`
      <h3 class="name">${displayName ?? name}</h3>
      <p class="age">${age === undefined ? "unknown" : `${typeof age}:${age}`}</p>
      ${verified ? html`<span class="verified">verified</span>` : null}
      <ul>${(tags ?? []).map((t) => html`<li>${t}</li>`)}</ul>
    `;
  }
}
