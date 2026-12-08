import * as _ from 'lodash';
import { Constants } from './constants';
import { IModelArrayProperties, ImportableFilePropertiesModel, ImportableFilePropertyValuesModel, ImportDataExtension } from '../../features/import-export-data/components/import-data/model';
import { Moment } from '../helperClasses/localization-helper';

export interface IAnswerData {
  date?: string | Moment;
  value: any;
}

export class AnswerModel {
  label: string;
  value: string;
  alert: boolean;
  order: number = 1;
  additionalQuestions: QuestionModel[];

  // used by ui
  collapsed: boolean;

  constructor(data = null) {
    this.label = _.get(data, 'label');
    this.value = _.get(data, 'value');
    this.alert = _.get(data, 'alert');
    this.order = _.get(data, 'order');

    this.additionalQuestions = _.map(
      _.get(data, 'additionalQuestions', null),
      (lData: any) => {
        return new QuestionModel(lData);
      });
    if (_.isEmpty(this.additionalQuestions)) {
      this.additionalQuestions = null;
    }
  }
}

/**
 * Matrix question row
 * - each row is answered like a single answer question (with the matrix answers as options) and its answer is stored under the row variable
 */
export class MatrixRowModel {
  text: string;
  variable: string;

  constructor(data = null) {
    this.text = _.get(data, 'text');
    this.variable = _.get(data, 'variable');
  }
}

export class QuestionModel {
  text: string;
  variable: string;
  category: string;
  required: boolean;
  inactive: boolean;
  multiAnswer: boolean;
  order: number = 1;
  answerType: string;
  answersDisplay: string;
  answers: AnswerModel[];
  matrixRows: MatrixRowModel[];

  // used by ui
  collapsed: boolean;

  // used by ui - matrix row questions (see getMatrixRowQuestions)
  matrixQuestion?: QuestionModel;

  constructor(data = null) {
    this.text = _.get(data, 'text');
    this.variable = _.get(data, 'variable');
    this.category = _.get(data, 'category');
    this.required = _.get(data, 'required');
    this.inactive = _.get(data, 'inactive');
    this.multiAnswer = _.get(data, 'multiAnswer');
    this.order = _.get(data, 'order');
    this.answerType = _.get(data, 'answerType');
    this.answersDisplay = _.get(data, 'answersDisplay', Constants.ANSWERS_DISPLAY.VERTICAL.value);

    this.answers = _.map(
      _.get(data, 'answers', []),
      (lData: any) => {
        return new AnswerModel(lData);
      });

    // matrix rows
    this.matrixRows = this.answerType === Constants.ANSWER_TYPES.MATRIX_SINGLE_SELECTION.value ?
      _.map(
        _.get(data, 'matrixRows', []),
        (lData: any) => {
          return new MatrixRowModel(lData);
        }) :
      undefined;
  }

  /**
   * Check if a question is a matrix (single choice grid) question
   */
  static isMatrix(question: QuestionModel): boolean {
    return question?.answerType === Constants.ANSWER_TYPES.MATRIX_SINGLE_SELECTION.value;
  }

  /**
   * A matrix question doesn't have an answer of its own
   * - each row is answered (and stored under its own variable) like a single answer question, using the matrix answers as options
   * - this converts rows to single answer questions (row questions keep a reference to their matrix question)
   */
  static getMatrixRowQuestions(question: QuestionModel): QuestionModel[] {
    // not a matrix ?
    if (
      !QuestionModel.isMatrix(question) ||
      !question.matrixRows?.length
    ) {
      return [];
    }

    // convert rows
    return question.matrixRows
      .filter((row) => !!row?.variable)
      .map((row) => {
        // create question
        const rowQuestion: QuestionModel = new QuestionModel({
          text: row.text,
          variable: row.variable,
          category: question.category,
          required: question.required,
          inactive: question.inactive,
          multiAnswer: false,
          answerType: Constants.ANSWER_TYPES.SINGLE_SELECTION.value,
          answersDisplay: Constants.ANSWERS_DISPLAY.HORIZONTAL.value,
          answers: (question.answers || []).map((answer) => ({
            label: answer.label,
            value: answer.value,
            alert: answer.alert,
            order: answer.order
          }))
        });

        // keep matrix
        rowQuestion.matrixQuestion = question;

        // finished
        return rowQuestion;
      });
  }

  /**
     * Determine questionnaire alerted answers from a template
     * @param template
     */
  static determineAlertAnswers(
    template: QuestionModel[]
  ): {
      [question_variable: string]: {
        [answer_value: string]: true
      }
    }
  {
    // map alert question answers to object for easy find
    const alertQuestionAnswers: {
      [question_variable: string]: {
        [answer_value: string]: true
      }
    } = {};
    const mapQuestions = (questions: QuestionModel[]) => {
      // get alerted answers
      if (questions) {
        for (let questionIndex: number = 0; questionIndex < questions.length; questionIndex++) {
          const question: QuestionModel = questions[questionIndex];

          // matrix ? => rows are answered using the matrix options (with their alert flag)
          if (QuestionModel.isMatrix(question)) {
            mapQuestions(QuestionModel.getMatrixRowQuestions(question));
            continue;
          }

          // alert applies only to those questions that have option values
          if (
            (
              question.answerType === Constants.ANSWER_TYPES.SINGLE_SELECTION.value ||
              question.answerType === Constants.ANSWER_TYPES.MULTIPLE_OPTIONS.value
            ) &&
            question.answers?.length > 0
          ) {
            for (let answerIndex: number = 0; answerIndex < question.answers.length; answerIndex++) {
              // get data
              const answer: AnswerModel = question.answers[answerIndex];

              // answer alert ?
              if (answer.alert) {
                // init
                if (!alertQuestionAnswers[question.variable]) {
                  alertQuestionAnswers[question.variable] = {};
                }

                // alert
                alertQuestionAnswers[question.variable][answer.value] = true;
              }

              // go through all sub questions
              if (answer.additionalQuestions?.length > 0) {
                mapQuestions(answer.additionalQuestions);
              }
            }
          }
        }
      }
    };

    // get alerted answers
    mapQuestions(template);

    // finished
    return alertQuestionAnswers;
  }

  /**
   * Used to format questionnaire properties before we use them to map and import data
   */
  static formatQuestionnaireImportDefs(
    modelProperties: ImportableFilePropertiesModel,
    modelPropertyValues: ImportableFilePropertyValuesModel,
    fieldsWithoutTokens: {
      [property: string]: string
    },
    suggestedFieldMapping: {
      [fileHeader: string]: string
    },
    modelArrayProperties: {
      [propertyPath: string]: IModelArrayProperties
    },
    fileType: ImportDataExtension,
    extraDataUsedToFormat: any,
    translate?: (token: string) => string
  ) {
    // determine if this is a flat file
    const isFlat: boolean = fileType !== ImportDataExtension.JSON;

    // determine questionnaire question types
    // - and the option that triggered each follow-up question of a multiple answers question, since exports prefix them with it (e.g. "Option A – Please specify")
    // - and the matrix of each matrix row, since exports prefix rows with it (e.g. "Symptoms – Fever")
    const questionTypes: {
      [variable: string]: string
    } = {};
    const parentAnswerLabels: {
      [variable: string]: string
    } = {};
    const determineTypes = (questions: QuestionModel[]) => {
      _.each(questions, (question: QuestionModel) => {
        // matrix ? => rows are single answer questions, exported as "Matrix text – Row text"
        if (question?.answerType === Constants.ANSWER_TYPES.MATRIX_SINGLE_SELECTION.value) {
          _.each(question.matrixRows, (row: MatrixRowModel) => {
            if (row?.variable) {
              questionTypes[row.variable] = Constants.ANSWER_TYPES.SINGLE_SELECTION.value;
              parentAnswerLabels[row.variable] = question.text;
            }
          });

          // finished
          return;
        }

        // map current question
        questionTypes[question.variable] = question.answerType;

        // check for sub-questions
        if (!_.isEmpty(question.answers)) {
          _.each(question.answers, (answer: AnswerModel) => {
            // map follow-up questions to the option that triggered them
            if (question.answerType === Constants.ANSWER_TYPES.MULTIPLE_OPTIONS.value) {
              _.each(answer.additionalQuestions, (childQuestion: QuestionModel) => {
                parentAnswerLabels[childQuestion.variable] = answer.label;
              });
            }

            // check children
            determineTypes(answer.additionalQuestions);
          });
        }
      });
    };
    determineTypes(extraDataUsedToFormat);

    // remap questionnaire answers api suggested maps
    const questionnaireParentKey: string = 'questionnaireAnswers.';
    if (suggestedFieldMapping) {
      _.each(suggestedFieldMapping, (modelKey: string, fileKey: string) => {
        // determine if we need to add type
        if (modelKey.startsWith(questionnaireParentKey)) {
          // retrieve variable
          const questionVariable: string = modelKey.substring(questionnaireParentKey.length);
          const qType: string = questionTypes[questionVariable];

          // map only if not already mapped
          const mustEndWith: string = (isFlat && qType === Constants.ANSWER_TYPES.MULTIPLE_OPTIONS.value) ? '[].value[]' : '[].value';
          if (!modelKey.endsWith(mustEndWith)) {
            suggestedFieldMapping[fileKey] = `${modelKey}${mustEndWith}`;
          }
        }
      });
    }

    // prepare questionnaire answers to be displayed properly by import system
    if (modelProperties.questionnaireAnswers) {
      const oldModelProperties: any = modelProperties.questionnaireAnswers;
      modelProperties.questionnaireAnswers = {};
      _.each(oldModelProperties, (answerLabel: string, variable: string) => {
        // map questionnaire answer to object with date & value properties
        const trimmedVar: string = variable.replace('_____A', '');
        modelProperties.questionnaireAnswers[`${variable}[]`] = {
          [(isFlat && questionTypes[trimmedVar] === Constants.ANSWER_TYPES.MULTIPLE_OPTIONS.value) ? 'value[]' : 'value']: 'LNG_PAGE_IMPORT_DATA_LABEL_QUESTIONNAIRE_ANSWERS_VALUE',
          date: 'LNG_PAGE_IMPORT_DATA_LABEL_QUESTIONNAIRE_ANSWERS_DATE'
        };

        // add parent object name
        // - follow-up questions of a multiple answers question and matrix rows use the same label as the export header, so they're matched / displayed with the option / matrix they belong to
        if (!fieldsWithoutTokens[`${questionnaireParentKey}${variable}[]`]) {
          fieldsWithoutTokens[`${questionnaireParentKey}${variable}[]`] = translate && answerLabel && parentAnswerLabels[trimmedVar] ?
            `${translate(parentAnswerLabels[trimmedVar])} – ${translate(answerLabel)}` :
            answerLabel;
        }
      });
    }

    // prepare questionnaire answers dropdown possible values
    if (modelPropertyValues.questionnaireAnswers) {
      const oldModelPropertyValues: any = modelPropertyValues.questionnaireAnswers;
      modelPropertyValues.questionnaireAnswers = {};
      _.each(oldModelPropertyValues, (dropdownOptions: any, variable: string) => {
        const trimmedVar: string = variable.replace('_____A', '');
        modelPropertyValues.questionnaireAnswers[`${variable}[]`] = {
          [(isFlat && questionTypes[trimmedVar] === Constants.ANSWER_TYPES.MULTIPLE_OPTIONS.value) ? 'value[]' : 'value']: dropdownOptions
        };
      });
    }

    // prepare array props for questionnaires
    _.each(modelArrayProperties, (definition: IModelArrayProperties, propertyPath: string) => {
      if (propertyPath.startsWith(questionnaireParentKey)) {
        // determine question variable
        const variable: string = propertyPath.substring(questionnaireParentKey.length);
        delete modelArrayProperties[propertyPath];

        // add the new options
        modelArrayProperties[`${questionnaireParentKey}${variable}[].${(isFlat && questionTypes[variable] === Constants.ANSWER_TYPES.MULTIPLE_OPTIONS.value) ? 'value[]' : 'value'}`] = definition;
        modelArrayProperties[`${questionnaireParentKey}${variable}[].date`] = definition;
      }
    });
  }
}
