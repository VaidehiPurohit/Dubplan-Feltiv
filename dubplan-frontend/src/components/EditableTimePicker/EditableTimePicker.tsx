import React from 'react';
import { TimePicker as AntdTimePicker } from 'antd';
import type { TimePickerProps } from 'antd';

export interface EditableTimePickerProps extends TimePickerProps {}

// Reusable hybrid TimePicker component implementing direct text keyboard editing
// (inputReadOnly={false}) synchronized with the visual wheel dropdown selection
export const EditableTimePicker = (props: EditableTimePickerProps) => {
  return (
    <AntdTimePicker
      format="hh:mm A"
      use12Hours
      inputReadOnly={false}
      {...props}
    />
  );
};

export default EditableTimePicker;
