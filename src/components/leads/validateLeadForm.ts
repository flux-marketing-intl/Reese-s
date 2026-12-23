interface LeadFormFields {
  custName: string;
  phoneNumber: string;
  extraPhones: string[];
  area: string;
  service: string;
  jobContext: string;
  postText?: string;
}

export function validateLeadForm(fields: LeadFormFields): string | null {
  const required = [
    ['Customer name', fields.custName],
    ['Phone number', fields.phoneNumber],
    ['Area', fields.area],
    ['Service', fields.service],
    ['Job context', fields.jobContext],
    ...(fields.postText === undefined ? [] : [['Post text', fields.postText]]),
  ];
  const missing = required.filter(([, value]) => !value.trim()).map(([label]) => label);
  if (missing.length) return `Complete the required fields: ${missing.join(', ')}.`;

  const blankExtra = fields.extraPhones.findIndex((phone) => !phone.trim());
  return blankExtra < 0 ? null : `Enter extra phone number ${blankExtra + 1} or remove that field.`;
}
