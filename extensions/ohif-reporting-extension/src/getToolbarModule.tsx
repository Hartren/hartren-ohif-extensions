const getClassName = (isToggled: boolean) => ({
  className: isToggled
    ? '!text-primary-active'
    : '!text-common-bright hover:!bg-primary-dark hover:text-primary-light',
});

export default function getToolbarModule({ servicesManager }) {
  return [
    {
      // Highlights the toolbar button while Reporting is open (docked or expanded).
      name: 'evaluate.reporting',
      evaluate: () => {
        const state = servicesManager.services.reportingStateService?.getState();
        return getClassName(!!state && state.mode !== 'rail');
      },
    },
  ];
}
